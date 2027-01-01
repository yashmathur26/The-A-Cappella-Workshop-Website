import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { randomBytes } from "crypto";
import rateLimit from "express-rate-limit";
import { parseCookieHeader } from "@supabase/ssr";
import { z } from "zod";
import { safeNextPath } from "@shared/safe-redirect";
import type { AuthSession } from "@shared/parent-forms";
import { finishGoogle, GOOGLE_CALLBACK_PATH, hasOwnGoogleSignIn, startGoogle } from "./google-sign-in";
import { sendSignInCode } from "./brevo";
import { limitEmailsPerVisitor, limitPerVisitor } from "./rate-limit";
import { recordProblem } from "./site-problems";
import { accountsStatus, appendCookie, authFor, dbAsParent, dbAsServer, hasSupabaseKeys } from "./supabase";

const NEXT_COOKIE = "tacw-next";
const GOOGLE_COOKIE = "tacw-google";
const PROOF_MAX_AGE_S = 15 * 60;
const RESET_SENT = "If an account exists for that email, we've sent reset instructions.";
const UNAVAILABLE = "Sign-in is unavailable right now. Please try again in a few minutes.";

export type Parent = {
  id: string; email: string; name: string | null; accessToken: string;
  /** Confirmed their email with a code, then left before choosing a password or Google. */
  needsSetup: boolean;
  google: boolean;
  remindersOff: boolean;
};

/** Kept in app_metadata, which only this server can change. Google counts as finished by itself. */
const needsSetup = (user: { app_metadata?: Record<string, any> } | null | undefined) =>
  user?.app_metadata?.needs_setup === true && !(user.app_metadata.providers ?? []).includes("google");

async function setNeedsSetup(userId: string, value: boolean) {
  const { error } = await dbAsServer().auth.admin.updateUserById(userId, { app_metadata: { needs_setup: value } });
  if (error) throw error;
}

export class AuthUnavailableError extends Error {}

/** The signed-in parent, checked with Supabase on every call. Null if signed out. */
export async function getParent(req: Request, res: Response): Promise<Parent | null> {
  if (!hasSupabaseKeys() || !/(^|;\s*)sb-/.test(req.headers.cookie ?? "")) return null;
  const auth = authFor(req, res);
  const { data, error } = await auth.getUser();
  if (error && (!error.status || error.status >= 500) && error.name === "AuthRetryableFetchError") {
    throw new AuthUnavailableError(error.message);
  }
  const user = data?.user;
  if (!user?.email || !user.email_confirmed_at) return null;
  const { data: s } = await auth.getSession();
  if (!s.session) return null;
  const meta = user.user_metadata ?? {};
  return {
    id: user.id,
    email: user.email.toLowerCase(),
    name: meta.full_name || meta.name || null,
    accessToken: s.session.access_token,
    needsSetup: needsSetup(user),
    google: (user.app_metadata?.providers ?? []).includes("google"),
    remindersOff: user.app_metadata?.reminders_off === true,
  };
}

/**
 * API guard: 401 when signed out, 403 while the account is unfinished,
 * otherwise sets res.locals.parent.
 */
export const requireParent = (req: Request, res: Response, next: NextFunction) => guard(req, res, next, false);
/** The same, but lets unfinished accounts in. Only for finishing them. */
const requireSignedIn = (req: Request, res: Response, next: NextFunction) => guard(req, res, next, true);

async function guard(req: Request, res: Response, next: NextFunction, unfinishedToo: boolean) {
  res.set("Cache-Control", "private, no-store");
  try {
    if (!(await accountsStatus()).configured) return res.status(503).json({ message: UNAVAILABLE });
    const parent = await getParent(req, res);
    if (!parent) return res.status(401).json({ code: "AUTH_REQUIRED", message: "Please sign in." });
    if (parent.needsSetup && !unfinishedToo) return res.status(403).json({ code: "SETUP_REQUIRED", message: "Finish your account first: make a password or continue with Google." });
    res.locals.parent = parent;
    next();
  } catch (err) {
    console.error("[auth] session check failed:", err instanceof Error ? err.message : err);
    res.status(503).json({ message: UNAVAILABLE });
  }
}

export async function isAdmin(parent: Parent): Promise<boolean> {
  const { data } = await dbAsParent(parent.accessToken).from("profiles").select("is_admin").eq("id", parent.id).maybeSingle();
  return data?.is_admin === true;
}

/**
 * Supabase makes the code and we send it ourselves. Its own emails can hold a
 * link instead, depending on the templates in its dashboard. Signing in makes
 * the account on first use; a reset for an unknown address sends nothing.
 */
async function emailCode(email: string, type: "magiclink" | "recovery" | "signup", signup?: { password: string; name?: string }): Promise<void> {
  const { data, error } = await dbAsServer().auth.admin.generateLink(
    type === "signup" ? { type, email, password: signup!.password, options: { data: signup!.name ? { full_name: signup!.name } : {} } } : { type, email },
  );
  // Already has an account: a code for that one.
  if (type === "signup" && ["email_exists", "user_already_exists"].includes(error?.code ?? "")) return emailCode(email, "recovery");
  if (type === "recovery" && error?.code === "user_not_found") return;
  if (error) throw error;
  if (!(await sendSignInCode(email, data.properties.email_otp))) throw new Error("the code email wasn't sent");
}

/** Reject state-changing requests sent from other websites. */
export function sameOrigin(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const origin = req.get("origin");
  let host: string | null = null;
  try {
    host = origin ? new URL(origin).host : null;
  } catch { /* malformed: rejected below */ }
  if (host !== req.get("host")) return res.status(403).json({ message: "Request blocked." });
  next();
}

/** Public address of this site. Set APP_BASE_URL in production so it can't be spoofed by a Host header. */
function baseUrl(req: Request): string {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured && process.env.NODE_ENV === "production") return configured;
  return `${req.get("x-forwarded-proto")?.split(",")[0] || req.protocol}://${req.get("host")}`;
}

/** True when this very sign-in is what confirmed the address (both times come from Supabase's clock). */
function justConfirmed(user: { email_confirmed_at?: string } | null, accessToken: string | undefined): boolean {
  if (!user?.email_confirmed_at || !accessToken) return false;
  const { iat } = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString());
  return Math.abs(iat - Date.parse(user.email_confirmed_at) / 1000) < 10;
}

/** Did this session prove control of the inbox (code or emailed link) in the last 15 minutes? */
function hasFreshEmailProof(accessToken: string): boolean {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString());
    const now = Date.now() / 1000;
    return (payload.amr ?? []).some(
      (m: { method: string; timestamp: number }) =>
        ["otp", "recovery", "magiclink"].includes(m.method) && now - m.timestamp < PROOF_MAX_AGE_S,
    );
  } catch {
    return false;
  }
}

const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);
const password = z.string().min(8, "Use at least 8 characters").max(72, "Use 72 characters or fewer");

function parse<T extends z.ZodTypeAny>(schema: T, req: Request, res: Response): z.infer<T> | null {
  const result = schema.safeParse(req.body);
  if (result.success) return result.data;
  res.status(400).json({ message: result.error.issues[0].message });
  return null;
}

/** Per-email attempt cap, on top of Supabase's per-IP limits. */
const limitPerEmail = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60_000,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => `${req.path}:${String(req.body?.email ?? "").trim().toLowerCase()}`,
    handler: (_req, res) => res.status(429).json({ message: "Too many attempts. Please wait 15 minutes and try again." }),
  });

const route = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error(`[auth] ${req.path} failed:`, err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(503).json({ message: UNAVAILABLE });
  }
};

/**
 * Someone adding Google to their account picked one with another email.
 * That would open a second, empty account, so sign them out of it and say so.
 */
async function isOtherAccount(auth: ReturnType<typeof authFor>, signedIn: Parent | null, googleEmail: string | undefined): Promise<boolean> {
  if (!signedIn || googleEmail?.toLowerCase() === signedIn.email) return false;
  await auth.signOut({ scope: "local" });
  return true;
}

export function registerAuthRoutes(app: Express) {
  const api = express.Router();
  api.use(express.json({ limit: "10kb" }), sameOrigin, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  api.get("/session", route(async (req, res) => {
    const status = await accountsStatus();
    const parent = status.configured ? await getParent(req, res) : null;
    const session: AuthSession = {
      ...status,
      user: parent && { email: parent.email, name: parent.name, isAdmin: await isAdmin(parent), needsSetup: parent.needsSetup },
    };
    res.json(session);
  }));

  api.use(async (_req, res, next) => {
    if ((await accountsStatus()).configured) return next();
    res.status(503).json({ message: UNAVAILABLE });
  });

  // Same answer whether or not the address already has an account. If it does
  // (say, from Google), we email that person a code too; entering it signs
  // them in to the existing account and adds the password to it.
  api.post("/signup", limitEmailsPerVisitor, limitPerEmail(8), route(async (req, res) => {
    const body = parse(z.object({ email, password, name: z.string().trim().max(120).optional() }), req, res);
    if (!body) return;
    try {
      await emailCode(body.email, "signup", body);
    } catch (err: any) {
      if (err?.code === "weak_password") return res.status(400).json({ message: err.message });
      throw err;
    }
    res.json({ ok: true, throttled: false });
  }));

  api.post("/login", limitPerVisitor(40), limitPerEmail(15), route(async (req, res) => {
    const body = parse(z.object({ email, password: z.string().min(1, "Enter your password").max(200) }), req, res);
    if (!body) return;
    const auth = authFor(req, res);
    const { error } = await auth.signInWithPassword(body);
    if (!error) return res.json({ ok: true });
    if (error.code === "email_not_confirmed") {
      await emailCode(body.email, "signup", body);
      return res.status(403).json({ code: "EMAIL_NOT_CONFIRMED", message: "Confirm your email to finish signing up." });
    }
    if (error.status === 429) return res.status(429).json({ message: "Too many attempts. Please wait a few minutes." });
    if (error.status === 400) return res.status(401).json({ message: "That email and password don't match." });
    throw error;
  }));

  // Sign in with an emailed code and no password. Creates the account on first
  // use, which is how a guest gets into theirs.
  api.post("/code", limitEmailsPerVisitor, limitPerEmail(8), route(async (req, res) => {
    const body = parse(z.object({ email }), req, res);
    if (!body) return;
    await emailCode(body.email, "magiclink");
    res.json({ ok: true, throttled: false });
  }));

  api.post("/verify", limitPerVisitor(40), limitPerEmail(10), route(async (req, res) => {
    const code = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your email");
    const body = parse(
      z.discriminatedUnion("purpose", [
        z.object({ purpose: z.literal("signup"), email, code, password }),
        z.object({ purpose: z.enum(["recovery", "login"]), email, code }),
      ]),
      req, res,
    );
    if (!body) return;
    const auth = authFor(req, res);
    const { data, error } = await auth.verifyOtp({
      email: body.email,
      token: body.code,
      // "email" accepts sign-up, login and recovery codes (see /signup).
      type: body.purpose === "recovery" ? "recovery" : "email",
    });
    if (error) {
      if (error.status === 429) return res.status(429).json({ message: "Too many attempts. Please wait a few minutes." });
      if (error.status && error.status < 500) return res.status(400).json({ message: "That code is wrong or has expired. Check it, or send a new one." });
      throw error;
    }
    const newAccount = justConfirmed(data.user, data.session?.access_token);
    if (body.purpose === "signup") {
      // Set the password again now the inbox is proven. Someone else may have
      // signed up with this address first, and their password would still be on
      // the unconfirmed account.
      const { error: pwError } = await auth.updateUser({ password: body.password });
      if (pwError && pwError.code !== "same_password") {
        await auth.signOut({ scope: "global" });
        console.error("[auth] could not set password after verification:", pwError.code);
        return res.status(400).json({ message: "Your email is confirmed, but we couldn't save that password. Use “Forgot password” to set one." });
      }
      if (needsSetup(data.user)) await setNeedsSetup(data.user!.id, false);
    } else if (newAccount) {
      // First proof of this inbox, and no password was typed just now. Any
      // password on the account was set by someone unproven, so replace it.
      const { error: pwError } = await auth.updateUser({ password: randomBytes(32).toString("base64url") });
      if (pwError) {
        await auth.signOut({ scope: "global" });
        throw pwError;
      }
      // The code alone doesn't finish an account: they still choose how to sign in.
      try {
        await setNeedsSetup(data.user!.id, true);
      } catch (err) {
        await auth.signOut({ scope: "global" });
        throw err;
      }
      return res.json({ ok: true, needsSetup: true });
    }
    res.json({ ok: true, needsSetup: body.purpose !== "signup" && needsSetup(data.user) });
  }));

  api.post("/forgot", limitEmailsPerVisitor, limitPerEmail(5), route(async (req, res) => {
    const body = parse(z.object({ email }), req, res);
    if (!body) return;
    // Not waited for: how long it takes would show whether there's an account.
    void emailCode(body.email, "recovery").catch((err) => console.warn("[auth] reset email not sent:", err?.code ?? err?.message));
    res.json({ message: RESET_SENT });
  }));

  // An ordinary signed-in session isn't enough to change the password: the
  // parent must have just entered an emailed code.
  api.post("/password", requireSignedIn, route(async (req, res) => {
    const body = parse(z.object({ password }), req, res);
    if (!body) return;
    const parent = res.locals.parent as Parent;
    if (!hasFreshEmailProof(parent.accessToken)) {
      return res.status(403).json({ code: "CODE_NEEDED", message: "That took a while, so please confirm your email again with a new code." });
    }
    const auth = authFor(req, res);
    const { error } = await auth.updateUser({ password: body.password });
    if (error && error.code !== "same_password") {
      if (error.status && error.status < 500) return res.status(400).json({ message: error.message });
      throw error;
    }
    if (parent.needsSetup) await setNeedsSetup(parent.id, false);
    await auth.signOut({ scope: "others" });
    res.json({ ok: true });
  }));

  api.post("/logout", route(async (req, res) => {
    await authFor(req, res).signOut({ scope: req.body?.everywhere === true ? "global" : "local" });
    res.json({ ok: true });
  }));

  app.use("/api/auth", api);

  app.get("/auth/google", async (req, res) => {
    const next = safeNextPath(req.query.next);
    try {
      if (!(await accountsStatus()).google) throw new Error("Google sign-in is not enabled");
      // Already signed in by code: this adds Google to the same email, so ask for that one.
      const hint = (await getParent(req, res))?.email;
      if (hasOwnGoogleSignIn()) {
        const { url, cookie } = startGoogle(baseUrl(req) + GOOGLE_CALLBACK_PATH, hint);
        appendCookie(res, GOOGLE_COOKIE, cookie, 600);
        appendCookie(res, NEXT_COOKIE, next, 3600);
        return res.redirect(url);
      }
      const { data, error } = await authFor(req, res).signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${baseUrl(req)}/auth/callback`,
          skipBrowserRedirect: true,
          queryParams: hint ? { login_hint: hint } : { prompt: "select_account" },
        },
      });
      if (error || !data.url) throw error ?? new Error("no URL");
      // Kept in a cookie, not the callback URL, so Supabase's redirect allow
      // list can hold one exact address.
      appendCookie(res, NEXT_COOKIE, next, 3600);
      res.redirect(data.url);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      console.error("[auth] Google sign-in could not start:", why);
      void recordProblem({ kind: "signin", message: "Signing in with Google couldn't start.", detail: why, page: "/login", browser: req.get("user-agent") });
      res.redirect(`/login?error=google&next=${encodeURIComponent(next)}`);
    }
  });

  app.get(GOOGLE_CALLBACK_PATH, async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie ?? "");
    const saved = (name: string) => cookies.find((c) => c.name === name)?.value ?? "";
    const next = safeNextPath(saved(NEXT_COOKIE));
    appendCookie(res, NEXT_COOKIE, "", 0);
    appendCookie(res, GOOGLE_COOKIE, "", 0);
    try {
      if (!hasOwnGoogleSignIn()) throw new Error("not set up");
      const google = await finishGoogle(
        baseUrl(req) + GOOGLE_CALLBACK_PATH, String(req.query.code ?? ""), String(req.query.state ?? ""), saved(GOOGLE_COOKIE),
      );
      const signedIn = await getParent(req, res);
      const auth = authFor(req, res);
      const { data, error } = await auth.signInWithIdToken({ provider: "google", ...google });
      if (error) throw error;
      if (await isOtherAccount(auth, signedIn, data.user?.email)) return res.redirect("/login?error=other-google");
      res.redirect(next);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      console.warn("[auth] Google callback failed:", why);
      if (req.query.error !== "access_denied") void recordProblem({ kind: "signin", message: "Signing in with Google didn't finish.", detail: why, page: "/login", browser: req.get("user-agent") });
      res.redirect(`/login?error=google&next=${encodeURIComponent(next)}`);
    }
  });

  app.get("/auth/callback", async (req, res) => {
    const saved = parseCookieHeader(req.headers.cookie ?? "").find((c) => c.name === NEXT_COOKIE)?.value;
    // The one internal /login target allowed; everything else is validated.
    const next = saved === "/login?mode=new-password" ? saved : safeNextPath(saved);
    appendCookie(res, NEXT_COOKIE, "", 0);
    try {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      if (!code || !(await accountsStatus()).configured) throw new Error("no code in callback");
      const signedIn = await getParent(req, res);
      const auth = authFor(req, res);
      const { data, error } = await auth.exchangeCodeForSession(code);
      if (error) throw error;
      if (await isOtherAccount(auth, signedIn, data.user?.email)) return res.redirect("/login?error=other-google");
      res.redirect(next);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      console.warn("[auth] callback failed:", why);
      if (req.query.error !== "access_denied") void recordProblem({ kind: "signin", message: "Signing in with Google didn't finish.", detail: why, page: "/login", browser: req.get("user-agent") });
      res.redirect(`/login?error=callback&next=${encodeURIComponent(safeNextPath(saved))}`);
    }
  });

  // Signed-out visitors never receive the dashboard or admin page itself.
  app.get(["/dashboard", "/dashboard/*", "/admin"], async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const parent = (await accountsStatus()).configured ? await getParent(req, res) : null;
      if (parent?.needsSetup) return res.redirect("/finish-account");
      if (parent && (req.path !== "/admin" || (await isAdmin(parent)))) return next();
      if (parent) return res.redirect("/dashboard");
    } catch (err) {
      console.error("[auth] page check failed:", err instanceof Error ? err.message : err);
    }
    res.redirect(`/login?next=${encodeURIComponent(safeNextPath(req.originalUrl))}`);
  });
}

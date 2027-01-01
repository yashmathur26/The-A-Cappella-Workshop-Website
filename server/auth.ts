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
const UNAVAILABLE = "Sign-in is unavailable right now. Please try again in a few minutes.";

export type Parent = {
  id: string; email: string; name: string | null; accessToken: string;
  google: boolean;
  remindersOff: boolean;
};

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
    google: (user.app_metadata?.providers ?? []).includes("google"),
    remindersOff: user.app_metadata?.reminders_off === true,
  };
}

/** API guard: 401 when signed out, otherwise sets res.locals.parent. */
export async function requireParent(req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "private, no-store");
  try {
    if (!(await accountsStatus()).configured) return res.status(503).json({ message: UNAVAILABLE });
    const parent = await getParent(req, res);
    if (!parent) return res.status(401).json({ code: "AUTH_REQUIRED", message: "Please sign in." });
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
 * There are no passwords: a code proves the inbox, and makes the account on
 * first use. Supabase makes the code and we send it ourselves. Its own emails
 * can hold a link instead, depending on the templates in its dashboard.
 */
async function emailCode(email: string): Promise<void> {
  const { data, error } = await dbAsServer().auth.admin.generateLink({ type: "magiclink", email });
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

const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);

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
      user: parent && { email: parent.email, name: parent.name, isAdmin: await isAdmin(parent) },
    };
    res.json(session);
  }));

  api.use(async (_req, res, next) => {
    if ((await accountsStatus()).configured) return next();
    res.status(503).json({ message: UNAVAILABLE });
  });

  // The same answer whether or not the address has an account.
  api.post("/code", limitEmailsPerVisitor, limitPerEmail(8), route(async (req, res) => {
    const body = parse(z.object({ email }), req, res);
    if (!body) return;
    await emailCode(body.email);
    res.json({ ok: true, throttled: false });
  }));

  api.post("/verify", limitPerVisitor(40), limitPerEmail(10), route(async (req, res) => {
    const code = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your email");
    const body = parse(z.object({ email, code }), req, res);
    if (!body) return;
    const auth = authFor(req, res);
    const { data, error } = await auth.verifyOtp({
      email: body.email,
      token: body.code,
      type: "email", // new accounts too
    });
    if (error) {
      if (error.status === 429) return res.status(429).json({ message: "Too many attempts. Please wait a few minutes." });
      if (error.status && error.status < 500) return res.status(400).json({ message: "That code is wrong or has expired. Check it, or send a new one." });
      throw error;
    }
    if (justConfirmed(data.user, data.session?.access_token)) {
      // First proof of this inbox. Any password on the account was set by
      // someone unproven, so replace it with one nobody knows.
      const { error: pwError } = await auth.updateUser({ password: randomBytes(32).toString("base64url") });
      if (pwError) {
        await auth.signOut({ scope: "global" });
        throw pwError;
      }
    }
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
    const next = safeNextPath(saved);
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
      if (parent && (req.path !== "/admin" || (await isAdmin(parent)))) return next();
      if (parent) return res.redirect("/dashboard");
    } catch (err) {
      console.error("[auth] page check failed:", err instanceof Error ? err.message : err);
    }
    res.redirect(`/login?next=${encodeURIComponent(safeNextPath(req.originalUrl))}`);
  });
}

import express, { type Express, type Request, type Response } from "express";
import { randomUUID } from "crypto";
import { parseCookieHeader } from "@supabase/ssr";
import { safeNextPath } from "@shared/safe-redirect";
import type { AuthSession, DashboardData, HealthAnswers } from "@shared/parent-forms";
import { OWNER_EMAIL, type AdminStudent } from "@shared/admin";
import { adminLinks, onlySummer } from "./admin-data";
import type { AdminSource } from "./admin-routes";
import { AnswerError, FormChangedError, healthUrl, readHealthAnswers } from "./google-forms";
import { appendCookie, hasSupabaseKeys } from "./supabase";

/**
 * Stand-in for parent accounts while Supabase isn't connected, so the sign-in
 * and dashboard screens can be used on localhost. Everything is sample data
 * held in memory: no emails, no payments, nothing sent to Google. Only ever on
 * in development, and it switches itself off once the Supabase keys are set.
 */
export const isAccountPreview = () => process.env.NODE_ENV === "development" && !hasSupabaseKeys();

const COOKIE = "tacw-preview";
const CODE = "123456";

type Account = { email: string; name: string; remindersOff?: boolean; password: string | null; google?: boolean; confirmed: boolean; balance: number; health: HealthAnswers | null; questionnaireDone: boolean };
const accounts = new Map<string, Account>();
const sessions = new Map<string, string>();

const emailOf = (req: Request) => String(req.body?.email ?? "").trim().toLowerCase();

function accountFor(email: string, name = ""): Account {
  let a = accounts.get(email);
  if (!a) accounts.set(email, (a = { email, name, password: null, confirmed: false, balance: 35000, health: null, questionnaireDone: false }));
  return a;
}
function signIn(res: Response, account: Account) {
  account.confirmed = true;
  const id = randomUUID();
  sessions.set(id, account.email);
  appendCookie(res, COOKIE, id, 7 * 24 * 3600);
}
function current(req: Request): Account | null {
  const id = parseCookieHeader(req.headers.cookie ?? "").find((c) => c.name === COOKIE)?.value;
  return accounts.get(sessions.get(id ?? "") ?? "") ?? null;
}

const needsSetup = (a: Account) => !a.password && !a.google;
/** Signed in with a finished account, or the response has been sent. */
function finished(req: Request, res: Response): Account | null {
  const a = current(req);
  if (!a) res.status(401).json({ message: "Please sign in." });
  else if (needsSetup(a)) res.status(403).json({ code: "SETUP_REQUIRED", message: "Finish your account first." });
  else return a;
  return null;
}

function dashboard(a: Account): DashboardData {
  const week = { fullPriceCents: 50000, locationName: "Lexington" };
  return {
    parent: { email: a.email, name: a.name, google: Boolean(a.google), reminders: !a.remindersOff },
    stale: false,
    formNames: ["health", "questionnaire"],
    campers: [{
      id: "sample-camper", name: "Sample Camper", formsSeason: 2026, health: a.health, questionnaireDone: a.questionnaireDone,
      enrollments: [
        { ...week, id: "s1", balanceItemId: "s1", weekId: "s1", weekLabel: "Sample week, Summer 2027", season: 2027, isPast: false, paidCents: 50000 - a.balance, balanceDueCents: a.balance, status: a.balance ? "deposit_paid" : "paid_in_full" },
        { ...week, id: "s2", balanceItemId: "s2", weekId: "s2", weekLabel: "Sample week, Summer 2026", season: 2026, isPast: true, paidCents: 50000, balanceDueCents: 0, status: "paid_in_full" },
      ],
    }],
  };
}

const admins = new Set([OWNER_EMAIL]);
export const previewEmail = async (req: Request) => current(req)?.email;

const SAMPLE_STUDENTS: AdminStudent[] = [
  {
    id: "1", name: "Ava Sample", emails: ["ava.parent@example.com", "other.parent@example.com"], signedUpAt: "2026-03-04T15:00:00Z",
    weeks: [
      { weekId: "lex-wk2", label: "August 3–7, 2026", location: "Lexington", season: 2026, paidCents: 15000, dueCents: 35000, status: "deposit", signedUpAt: "2026-03-04T15:00:00Z" },
      { weekId: "lex-wk3", label: "August 10–14, 2026", location: "Lexington", season: 2026, paidCents: 50000, dueCents: 0, status: "paid", signedUpAt: "2026-03-04T15:00:00Z" },
      { weekId: "sample-2027", label: "July 26–30, 2027", location: "Lexington", season: 2027, paidCents: 15000, dueCents: 35000, status: "deposit", signedUpAt: "2027-02-01T15:00:00Z" },
    ],
    account: {
      parentName: "Sam Sample", questionnaireDone: false, formsDone: 1, formsAsked: 1,
      health: {
        submittedAt: "2026-06-01T15:00:00Z",
        answers: [
          { id: "1", title: "Student Name", under: "", values: ["Ava Sample"] },
          { id: "2", title: "Name", under: "Emergency Contact #1", values: ["Sam Sample"] },
          { id: "3", title: "Name", under: "Emergency Contact #2", values: ["Lee Sample"] },
          { id: "4", title: "Does your student have any known allergies?", under: "Emergency Contact #2", values: ["Peanuts"] },
          { id: "shirt", title: "T-shirt size", under: "", values: ["Youth L"] },
        ],
      },
    },
  },
  { id: "2", name: "Ben Sample", emails: ["ben.parent@example.com"], signedUpAt: "2026-04-11T15:00:00Z", account: null, weeks: [{ weekId: "nw-wk2", label: "July 13–17, 2026", location: "Newton", season: 2026, paidCents: 60000, dueCents: 0, status: "paid", signedUpAt: "2026-04-11T15:00:00Z" }] },
  { id: "3", name: "Cleo Sample", emails: ["cleo.parent@example.com"], signedUpAt: "2026-05-20T15:00:00Z", account: null, weeks: [{ weekId: "lex-wk1", label: "July 27–31, 2026", location: "Lexington", season: 2026, paidCents: 0, dueCents: 0, status: "form_only", signedUpAt: "2026-05-20T15:00:00Z", onSheet: { status: "OVERDUE", method: "" } }] },
];

export const previewAdmin = (): AdminSource => ({
  guard: [(req, res, next) => {
    const a = current(req);
    if (!a) return res.status(401).json({ message: "Please sign in." });
    if (!admins.has(a.email)) return res.status(403).json({ message: "This page is only for camp admins." });
    res.locals.parent = { id: a.email, email: a.email, name: a.name, accessToken: "" };
    next();
  }],
  people: async () => Array.from(accounts.values(), (a) => ({
    id: a.email, email: a.email, name: a.name, signsInWith: [a.password ? "Email" : "Google"],
    joinedAt: "2026-05-01T12:00:00Z", lastSignInAt: a.confirmed ? new Date().toISOString() : null, confirmed: a.confirmed, isAdmin: admins.has(a.email),
  })),
  students: async (_req, _res, _fresh, year) => ({ students: onlySummer(SAMPLE_STUDENTS, year), sheetLoaded: true, checkedAt: new Date().toISOString() }),
  links: adminLinks,
  admins: {
    list: async () => Array.from(admins),
    add: async (email) => void admins.add(email),
    remove: async (email) => void admins.delete(email),
  },
});

export function registerPreviewAccounts(app: Express) {
  console.log(`[preview] Supabase isn't connected: accounts use sample data. Every sign-in code is ${CODE}.`);
  const json = express.json({ limit: "50kb" });

  app.get("/api/auth/session", (req, res) => {
    const a = current(req);
    const session: AuthSession = { configured: true, google: true, preview: true, user: a && { email: a.email, name: a.name, isAdmin: admins.has(a.email), needsSetup: needsSetup(a) } };
    res.set("Cache-Control", "no-store").json(session);
  });

  app.post("/api/auth/:action", json, (req, res) => {
    const email = emailOf(req);
    const password = String(req.body?.password ?? "");
    const bad = (status: number, message: string, code?: string) => res.status(status).json({ message, code });
    const needsEmail = ["signup", "login", "code", "forgot", "verify"].includes(req.params.action);
    if (needsEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(400, "Enter a valid email address");

    switch (req.params.action) {
      case "signup":
        if (password.length < 8) return bad(400, "Use at least 8 characters");
        accountFor(email, String(req.body.name ?? "").trim());
        return res.json({ ok: true });
      case "code":
        return res.json({ ok: true });
      case "login": {
        const a = accounts.get(email);
        if (!a?.password || a.password !== password) return bad(401, "That email and password don't match.");
        signIn(res, a);
        return res.json({ ok: true });
      }
      case "forgot":
        return res.json({ message: "If an account exists for that email, we've sent reset instructions." });
      case "verify": {
        if (req.body.code !== CODE) return bad(400, "That code is wrong or has expired. Check it, or send a new one.");
        const a = accountFor(email);
        if (req.body.purpose === "signup") a.password = password;
        signIn(res, a);
        return res.json({ ok: true, needsSetup: needsSetup(a) });
      }
      case "password": {
        const a = current(req);
        if (!a) return bad(401, "Please sign in.");
        if (password.length < 8) return bad(400, "Use at least 8 characters");
        a.password = password;
        return res.json({ ok: true });
      }
      case "logout":
        appendCookie(res, COOKIE, "", 0);
        return res.json({ ok: true });
      default:
        return bad(404, "Not found");
    }
  });

  app.get("/auth/google", (req, res) => {
    // ?admin=1 signs in as the workshop, to try the admin page.
    const now = current(req);
    const a = req.query.admin ? accountFor(OWNER_EMAIL, "The A Cappella Workshop") : now && needsSetup(now) ? now : accountFor("google.parent@example.com", "Google Parent");
    a.google = true;
    signIn(res, a);
    res.redirect(safeNextPath(req.query.next));
  });

  app.get("/api/parent/dashboard", (req, res) => {
    const a = finished(req, res);
    if (!a) return;
    res.json(dashboard(a));
  });
  app.put("/api/parent/profile", json, (req, res) => {
    const a = finished(req, res);
    if (!a) return;
    a.name = String(req.body.name ?? "").trim();
    res.json({ name: a.name });
  });
  app.put("/api/parent/reminders", json, (req, res) => {
    const a = finished(req, res);
    if (!a) return;
    a.remindersOff = req.body.on !== true;
    res.json({ reminders: !a.remindersOff });
  });
  app.put("/api/parent/campers/:id/health", json, async (req, res) => {
    const a = finished(req, res);
    if (!a) return;
    try {
      a.health = await readHealthAnswers(healthUrl(2026)!, req.body?.answers ?? {}, req.body?.version);
      res.json({ health: a.health });
    } catch (err) {
      if (err instanceof AnswerError) return res.status(400).json({ message: err.message, field: err.field });
      if (err instanceof FormChangedError) return res.status(409).json({ code: "FORM_CHANGED", message: err.message });
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });
  app.post("/api/parent/campers/:id/questionnaire", json, (req, res) => {
    const a = finished(req, res);
    if (!a) return;
    a.questionnaireDone = true;
    res.json({ ok: true });
  });

  // The dashboard's pay button. Never reaches Stripe; /pay-balance (which
  // sends a token) carries on to the real route.
  app.post("/api/balance-checkout", json, (req, res, next) => {
    if (req.body?.token) return next();
    const a = finished(req, res);
    if (!a) return;
    a.balance = 0;
    res.json({ url: "/dashboard?paid=1" });
  });

  app.get(["/dashboard", "/dashboard/*", "/admin"], (req, res, next) =>
    current(req) && needsSetup(current(req)!) ? res.redirect("/finish-account") : current(req) ? (req.path === "/admin" && !admins.has(current(req)!.email) ? res.redirect("/dashboard") : next()) : res.redirect(`/login?next=${encodeURIComponent(safeNextPath(req.originalUrl))}`));
}

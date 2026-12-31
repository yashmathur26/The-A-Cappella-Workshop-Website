import type Stripe from "stripe";
import { FORM_TITLES, healthOf } from "@shared/parent-forms";
import { findWeek } from "@shared/site-settings";
import type { AdminReminders } from "@shared/admin";
import { forSummer, groupStudents, listUsers, loadEveryone, loadFormAnswers, type Everyone, type FormAnswers } from "./admin-data";
import { groupFamilies, type Families } from "./families";
import { classifyPayment, namesLikelySame, normalizeChildName } from "./balance";
import { emailsLeftToday, sendRawEmail } from "./brevo";
import { button, emailPage, escapeHtml, rows, smallText, text } from "./email-layout";
import { formNames } from "./google-forms";
import { seasonOf } from "./parent-sync";
import { recordProblem } from "./site-problems";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

const DAY = 24 * 60 * 60_000;
/** Left unused every night, so sign-in codes still arrive. They share the same daily limit. */
const KEEP_FOR_CODES = 60;

export type Reminder = {
  email: string;
  forms: { camper: string; forms: string[] }[];
  balances: { camper: string; week: string; cents: number }[];
  campStarts: number;
  lastSentAt: string | null;
};

const startOf = (weekId: string) => {
  const start = findWeek(weekId)?.start;
  return start ? Date.parse(`${start}T09:00:00-04:00`) : null;
};

/**
 * First reminder 2 days after signing up, then weekly; every 3 days in the
 * last 2 weeks before camp. Nothing once the week has started.
 */
export function reminderDue(now: number, signedUpAt: number, campStarts: number, lastSentAt: number | null): boolean {
  if (now >= campStarts || now - signedUpAt < 2 * DAY) return false;
  if (lastSentAt === null) return true;
  // An hour's slack, as the nightly run doesn't happen at the exact same minute.
  return now - lastSentAt >= (campStarts - now <= 14 * DAY ? 3 : 7) * DAY - 60 * 60_000;
}

/**
 * Everyone who should hear from us now: one email per parent, covering all
 * their children. Whoever's camp starts soonest comes first, then whoever has
 * waited longest, because there may not be room for all of them tonight.
 */
export function planReminders(everyone: Everyone, answers: FormAnswers, sent: Map<string, string | null>, now: number): Reminder[] {
  const { results, sheet } = everyone;

  // Two parents can each have a record of the same child. If either is paid up
  // or has done the forms, don't chase the other. A child in another family with
  // the same name is somebody else.
  const families = new Map<number, Families>();
  const familyOf = (email: string, weekId: string) => {
    const season = seasonOf(weekId, "");
    if (!families.has(season)) families.set(season, groupFamilies(forSummer(everyone, season).people));
    return families.get(season)!.of(email);
  };
  const childKey = (email: string, name: string, weekId: string) => `${familyOf(email, weekId)}|${normalizeChildName(name)}`;
  const paidUp = new Set<string>();
  for (const r of results) {
    const owing = new Set(r.items.map((i) => i.id));
    for (const h of r.history) if (!owing.has(h.id)) paidUp.add(`${childKey(r.parentEmail, h.studentName, h.weekId)}|${h.weekId}`);
  }
  // The rest of a card deposit is often paid by Zelle, which only the sheet knows.
  const fullRows = sheet.rows.filter((r) => classifyPayment(r.payment) === "full");
  // Names on it are often spelled differently, so any FULL PAID row from this parent
  // for that week counts, unless it's plainly for their other child.
  const sheetSaysPaid = (email: string, name: string, weekId: string, siblings: string[]) => {
    const n = normalizeChildName(name);
    return fullRows.some((r) => {
      if (!r.weekIds.includes(weekId)) return false;
      const other = normalizeChildName(r.studentName);
      if (n.includes(" ") && other === n) return !r.emails.length || familyOf(r.emails[0], weekId) === familyOf(email, weekId);
      return r.emails.includes(email) && !siblings.some((s) => s !== n && namesLikelySame(other, s));
    });
  };

  const parentsOf = new Map<string, string[]>();
  for (const s of groupStudents(everyone)) for (const e of s.emails) parentsOf.set(`${s.id.split("|")[0]}|${e}|${normalizeChildName(s.name)}`, s.emails);
  const formsLeft = (email: string, name: string, season: number) => {
    const n = normalizeChildName(name);
    const rows = (parentsOf.get(`${season}|${email}|${n}`) ?? [email]).flatMap((e) => answers.get(`${e}|${n}`)?.forms ?? []).filter((f) => f.season === season);
    return formNames(season).filter((f) => !rows.some((r) => (f === "health" ? healthOf(r) : Boolean(r.questionnaire))));
  };

  const list: (Reminder & { signedUpAt: number })[] = [];
  for (const r of results) {
    const upcoming = r.history.filter((h) => (startOf(h.weekId) ?? 0) > now);
    if (!upcoming.length) continue;
    const ids = new Set(upcoming.map((h) => h.id));
    const children = upcoming.map((h) => normalizeChildName(h.studentName));

    const balances = r.items
      .filter((i) => ids.has(i.id) && !paidUp.has(`${childKey(r.parentEmail, i.studentName, i.weekId)}|${i.weekId}`) && !sheetSaysPaid(r.parentEmail, i.studentName, i.weekId, children))
      .map((i) => ({ camper: i.studentName, week: i.weekLabel, cents: i.balanceDueCents }));

    const seasons = new Map<string, { camper: string; season: number }>();
    for (const h of upcoming) {
      const season = seasonOf(h.weekId, h.weekLabel);
      seasons.set(`${normalizeChildName(h.studentName)}|${season}`, { camper: h.studentName, season });
    }
    const forms = Array.from(seasons.values())
      .map(({ camper, season }) => ({ camper, forms: formsLeft(r.parentEmail, camper, season).map((f) => FORM_TITLES[f]) }))
      .filter((f) => f.forms.length > 0);
    if (!balances.length && !forms.length) continue;

    const campStarts = Math.min(...upcoming.map((h) => startOf(h.weekId)!));
    const signedUpAt = Math.min(...upcoming.map((h) => (h.signedUpAt ? Date.parse(h.signedUpAt) : 0)));
    const lastSentAt = sent.get(r.parentEmail) ?? null;
    if (!reminderDue(now, signedUpAt, campStarts, lastSentAt ? Date.parse(lastSentAt) : null)) continue;
    list.push({ email: r.parentEmail, forms, balances, campStarts, lastSentAt, signedUpAt });
  }
  return list
    .sort((a, b) => a.campStarts - b.campStarts || (a.lastSentAt ?? "").localeCompare(b.lastSentAt ?? "") || a.signedUpAt - b.signedUpAt)
    .map(({ signedUpAt, ...reminder }) => reminder);
}

// --- The emails ----------------------------------------------------------

const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const monthDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" });
const joined = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Opens the sign-in page with their email filled in. After the #, so it never reaches a server log. */
const signInLink = (siteUrl: string, email: string) => `${siteUrl}/login?mode=code#email=${encodeURIComponent(email)}`;
const howToSignIn = (email: string) => smallText(`Sign in with ${escapeHtml(email)}. We'll email you a code, so you don't need a password.`);
const WHY = "You're getting this because you signed up for camp.";

export function reminderEmail(r: Reminder, siteUrl: string): { subject: string; html: string } {
  const campers = joined(Array.from(new Set([...r.forms, ...r.balances].map((x) => x.camper))));
  const need = r.forms.length && r.balances.length ? "forms and balance" : r.forms.length ? "forms" : "balance";
  const starts = `Camp starts ${monthDay(r.campStarts)}.`;
  const body = text("Hi,")
    + text(`${starts} Before then, we still need:`)
    + rows([
      ...r.forms.flatMap((f) => f.forms.map((title) => ({ title, detail: f.camper }))),
      ...r.balances.map((b) => ({ title: "Balance due", detail: `${b.camper}, ${b.week}`, right: dollars(b.cents) })),
    ])
    + button(need === "forms" ? "Fill in forms" : need === "balance" ? "Pay balance" : "Go to my account", signInLink(siteUrl, r.email))
    + howToSignIn(r.email)
    + (r.balances.length ? smallText("Already paid by Zelle or check? You can ignore the balance while we update our records.") : "");
  return { subject: `Camp ${need} for ${campers}`, html: emailPage(body, { preview: starts, why: WHY }) };
}

export const foundEmail = (email: string, siteUrl: string) => ({
  subject: "Your camp sign-up",
  html: emailPage(
    text("Hi,") + text("You asked which email your camp sign-up is under. It's this one.") + button("Go to my account", signInLink(siteUrl, email))
      + howToSignIn(email) + smallText("If you didn't ask, you can ignore this email."),
    { preview: "It's under this email address.", why: WHY },
  ),
});

// --- Sending -------------------------------------------------------------

// Last sent time by email, for guests and accounts alike.
const log = () => dbAsServer().from("guest_registrations");

export async function lastReminders(): Promise<Map<string, string | null>> {
  const sent = new Map<string, string | null>();
  for (let from = 0; ; from += 500) {
    const { data, error } = await log().select("email, last_sent_at").order("email").range(from, from + 499);
    if (error) throw new Error(error.message);
    for (const row of data) sent.set(row.email, row.last_sent_at);
    if (data.length < 500) return sent;
  }
}

async function plan(stripe: Stripe, fresh: boolean) {
  const [{ data }, answers, sent, users] = await Promise.all([loadEveryone(stripe, fresh), loadFormAnswers(dbAsServer()), lastReminders(), listUsers()]);
  // Without the sheet, families who paid by Zelle or check would be chased.
  if (!data.sheet.loaded) throw new Error("the tracker sheet couldn't be opened");
  const optedOut = new Set(users.filter((u) => u.app_metadata?.reminders_off === true).map((u) => u.email?.toLowerCase()));
  return planReminders(data, answers, sent, Date.now()).filter((r) => !optedOut.has(r.email.toLowerCase()));
}

export const siteAddress = () => process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
const remindersOff = () => process.env.FORM_REMINDERS === "off";

/** The evening run: sends as many as today's email limit leaves room for. The rest wait for tomorrow. */
export async function sendReminders(stripe: Stripe): Promise<void> {
  const siteUrl = siteAddress();
  if (remindersOff() || !siteUrl) return;
  try {
    const due = await plan(stripe, true);
    if (!due.length) return;
    const room = Math.max(0, (await emailsLeftToday()) - KEEP_FOR_CODES);
    let sent = 0;
    for (const r of due.slice(0, room)) {
      // Claim it: if another copy of the server got here first, the row no
      // longer holds the time we read, and nothing is updated.
      const before = r.lastSentAt;
      const made = await log().upsert({ email: r.email }, { onConflict: "email", ignoreDuplicates: true });
      const claim = log().update({ last_sent_at: new Date().toISOString() }).eq("email", r.email);
      const { data: claimed, error } = await (before ? claim.eq("last_sent_at", before) : claim.is("last_sent_at", null)).select("email");
      if (made.error || error) throw new Error((made.error ?? error)!.message);
      if (!claimed.length) continue;

      const { subject, html } = reminderEmail(r, siteUrl);
      if (!(await sendRawEmail(r.email, subject, html, { brevoOnly: true }))) {
        await log().update({ last_sent_at: before }).eq("email", r.email);
        break; // probably the limit; try again tomorrow
      }
      sent++;
    }
    console.log(`[reminders] ${sent} sent, ${due.length - sent} waiting`);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    console.error("[reminders] not sent tonight:", why);
    void recordProblem({ kind: "email", message: "Tonight's reminder emails weren't sent. The website tries again tomorrow.", detail: why });
  }
}

/** For the admin page. */
export async function reminderStatus(stripe: Stripe | null): Promise<AdminReminders> {
  if (!stripe || !hasSupabaseKeys()) return { waiting: 0, room: null, problem: "Reminder emails only go out from the live website." };
  const waiting = (await plan(stripe, false)).length;
  if (process.env.NODE_ENV !== "production") return { waiting, room: null, problem: "Reminder emails only go out from the live website." };
  if (remindersOff()) return { waiting, room: null, problem: "Reminder emails are turned off in Railway (FORM_REMINDERS)." };
  if (!siteAddress()) return { waiting, room: null, problem: "Reminder emails are off until APP_BASE_URL is set in Railway." };
  try {
    return { waiting, room: Math.max(0, (await emailsLeftToday()) - KEEP_FOR_CODES), problem: null };
  } catch {
    return { waiting, room: null, problem: "Brevo didn't accept the website's key, so reminder emails can't go out. Put a new Brevo API key in Railway." };
  }
}

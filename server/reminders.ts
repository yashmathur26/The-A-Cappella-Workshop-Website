import type Stripe from "stripe";
import { FORM_TITLES, healthOf, isFormDone, sentForms } from "@shared/parent-forms";
import { findWeek } from "@shared/site-settings";
import type { AdminReminders } from "@shared/admin";
import { forSummer, groupStudents, listUsers, loadEveryone, loadFormAnswers, type Everyone, type FormAnswers } from "./admin-data";
import { groupFamilies, type Families } from "./families";
import { classifyPayment, namesLikelySame, normalizeChildName } from "./balance";
import { emailsLeftToday, sendRawEmail } from "./brevo";
import { button, CAMP_EMAIL, emailPage, escapeHtml, letterPage, link, list, smallText, text } from "./email-layout";
import { campForms } from "./google-forms";
import { seasonOf } from "./parent-sync";
import { recordProblem } from "./site-problems";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

const DAY = 24 * 60 * 60_000;
/** Left unused every night, so sign-in codes still arrive. They share the same daily limit. */
const KEEP_FOR_CODES = 60;

/**
 * How many parents can be emailed tonight. Each takes two: theirs, and the copy
 * in the workshop's inbox that their reply joins up with.
 */
const roomTonight = async () => Math.max(0, Math.floor(((await emailsLeftToday()) - KEEP_FOR_CODES) / 2));

export type Reminder = {
  email: string;
  forms: { camper: string; forms: string[] }[];
  balances: { camper: string; week: string; cents: number }[];
  campStarts: number;
  /** False while a week has a name and no dates yet, so the email doesn't promise a day. */
  dated: boolean;
  /** The parent's first name, or empty when we don't have one we're sure of. */
  parent: string;
  lastSentAt: string | null;
};

const startOf = (weekId: string) => {
  const start = findWeek(weekId)?.start;
  return start ? Date.parse(`${start}T09:00:00-04:00`) : null;
};

/** Saturday or Sunday in Massachusetts, right before a camp that starts that week. */
const isWeekendBefore = (now: number, campStarts: number) =>
  campStarts - now < 7 * DAY && ["Sat", "Sun"].includes(new Date(now).toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" }));

/**
 * First reminder 2 days after signing up, then monthly; weekly in the last 2
 * weeks before camp, and daily on the weekend before it. Nothing once the week
 * has started.
 */
export function reminderDue(now: number, signedUpAt: number, campStarts: number, lastSentAt: number | null): boolean {
  if (now >= campStarts || now - signedUpAt < 2 * DAY) return false;
  if (lastSentAt === null) return true;
  const days = isWeekendBefore(now, campStarts) ? 1 : campStarts - now <= 14 * DAY ? 7 : 30;
  // Some slack, as the nightly run doesn't happen at the exact same minute.
  return now - lastSentAt >= days * DAY - 2 * 60 * 60_000;
}

/**
 * Everyone who should hear from us now: one email per parent, covering all
 * their children. Whoever's camp starts soonest comes first, then whoever has
 * waited longest, because there may not be room for all of them tonight.
 */
export function planReminders(everyone: Everyone, answers: FormAnswers, sent: Map<string, string | null>, now: number, accountNames = new Map<string, string>(), /** Whether or not it's time for one. */ anytime = false): Reminder[] {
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
    return campForms(season).filter((f) => !f.optional && !rows.some((r) => isFormDone({ health: healthOf(r), sent: sentForms(r) }, f.name)));
  };

  // The name typed next to this email. A form can carry two emails and one name,
  // so the name only goes with the one in the parent's box.
  const parentName = (email: string, children: string[]) => {
    const names = [
      ...sheet.rows.filter((row) => row.parentEmail === email).map((row) => row.parentName),
      accountNames.get(email) ?? "",
      ...everyone.people.filter((p) => p.card && p.emails[0] === email && (p.alsoEmails ?? []).every((e) => e === email)).flatMap((p) => p.parents),
    ];
    // Some people type the child's name in the parent's box.
    return names.filter((n) => !children.includes(normalizeChildName(n))).map(firstNameOf).find(Boolean) ?? "";
  };

  const due: (Reminder & { signedUpAt: number })[] = [];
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
      .map(({ camper, season }) => ({ camper, forms: formsLeft(r.parentEmail, camper, season).map((f) => f.title) }))
      .filter((f) => f.forms.length > 0);
    if (!balances.length && !forms.length) continue;

    const campStarts = Math.min(...upcoming.map((h) => startOf(h.weekId)!));
    const signedUpAt = Math.min(...upcoming.map((h) => (h.signedUpAt ? Date.parse(h.signedUpAt) : 0)));
    const lastSentAt = sent.get(r.parentEmail) ?? null;
    if (!anytime && !reminderDue(now, signedUpAt, campStarts, lastSentAt ? Date.parse(lastSentAt) : null)) continue;
    const first = upcoming.find((h) => startOf(h.weekId) === campStarts)!;
    due.push({ email: r.parentEmail, parent: parentName(r.parentEmail.toLowerCase(), children), forms, balances, campStarts, dated: !findWeek(first.weekId)?.name, lastSentAt, signedUpAt });
  }
  return due
    .sort((a, b) => a.campStarts - b.campStarts || (a.lastSentAt ?? "").localeCompare(b.lastSentAt ?? "") || a.signedUpAt - b.signedUpAt)
    .map(({ signedUpAt, ...reminder }) => reminder);
}

// --- The emails ----------------------------------------------------------

const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const monthDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" });
const joined = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Opens the sign-in page with their email filled in. After the #, so it never reaches a server log. */
const signInLink = (siteUrl: string, email: string) => `${siteUrl}/login?mode=code#email=${encodeURIComponent(email)}`;
const signInHelp = (email: string) => `Sign in with ${escapeHtml(email)} using Google, or we'll email you a code, so you don't need a password.`;
const howToSignIn = (email: string) => smallText(signInHelp(email));
const WHY = "You're getting this because you signed up for camp.";

const possessive = (name: string) => `${name}'s`;

/**
 * What to call a parent: "Jennifer" for "JENNIFER A. SAMPLE", "John and Mary"
 * for "John & Mary Smith". Empty when it isn't clearly a first name.
 */
export function firstNameOf(full: string): string {
  let name = full.trim().replace(/\s+/g, " ");
  if (name.includes(",")) name = name.split(",")[1].trim(); // "Smith, John"
  const first = (part: string) => {
    const untitled = part.trim().replace(/^((mr|mrs|ms|miss|dr|prof)\b\.?\s*)+/i, "");
    const word = untitled.split(" ")[0];
    if (untitled !== part.trim() && word === untitled) return ""; // "Dr. Lee" has no first name
    if (word.length < 2 || !/^[^\s\d@._()"!?:;*#+=<>\\|]+$/.test(word)) return "";
    return word === word.toLowerCase() || word === word.toUpperCase() ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word;
  };
  const both = name.split(/\s+(?:and|&)\s+|\s*[&/]\s*/i).map(first);
  return both.length <= 2 && both.every(Boolean) ? both.join(" and ") : "";
}

/** These read better in small letters. A name camp typed stays as it is. */
const OUR_TITLES: string[] = Object.values(FORM_TITLES);

/** A short note from the workshop, saying only what this family still has to do. */
export function reminderEmail(r: Reminder, siteUrl: string): { subject: string; html: string } {
  const camperNames = Array.from(new Set([...r.forms, ...r.balances].map((x) => x.camper)));
  // First names read better, unless two of them would be the same.
  const firsts = camperNames.map((n) => n.trim().split(/\s+/)[0]);
  const short = (name: string) => (new Set(firsts).size === firsts.length ? name.trim().split(/\s+/)[0] : name.trim());
  const campers = joined(camperNames.map(short));
  // In full in the subject, so two families with an Ava aren't mixed up in the workshop's inbox.
  const whose = possessive(joined(camperNames.map((n) => n.trim())));

  const formItems = r.forms.flatMap((f) => f.forms.map((title) => `${possessive(short(f.camper))} ${OUR_TITLES.includes(title) ? title.toLowerCase() : title}`));
  const balanceItems = r.balances.map((b) => `${possessive(short(b.camper))} remaining balance of ${dollars(b.cents)} for ${b.week}`);
  const items = [...formItems, ...balanceItems].map(escapeHtml);

  const camp = r.dated ? `camp on ${monthDay(r.campStarts)}` : "camp";
  const it = items.length === 1 ? "it" : "them";
  const todo = !balanceItems.length ? `fill ${it} in` : !formItems.length ? `pay ${it}` : "take care of everything";
  const body = text(r.parent ? `Hi ${escapeHtml(r.parent)},` : "Hi,")
    + text(`We're looking forward to seeing ${escapeHtml(campers)} at ${camp}!`
      + (items.length === 1 ? ` We're just missing one thing before then: ${items[0]}.` : " We're just missing a few things before then:"))
    + (items.length > 1 ? list(items) : "")
    + text(`You can ${todo} ${link("on your account page", signInLink(siteUrl, r.email))}. ${signInHelp(r.email)}`)
    + (balanceItems.length ? text("If you've already paid by Zelle, you can ignore the balance while we update our records.") : "")
    + text(`If you have any questions, just reply to this email or write to us at ${link(CAMP_EMAIL, `mailto:${CAMP_EMAIL}`)}.`)
    + text("Best,<br>The A Cappella Workshop");
  const subject = !balanceItems.length ? `${whose} camp form${formItems.length === 1 ? "" : "s"}` : !formItems.length ? `${whose} camp balance` : `A few things left for ${whose} camp`;
  return { subject, html: letterPage(body, `Don't want these reminders? Sign in and turn them off under Account settings.`) };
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
    for (const row of data) if (!row.email.includes("|")) sent.set(row.email, row.last_sent_at);
    if (data.length < 500) return sent;
  }
}

// Each email sent also gets a row of its own in the same table, named
// "<parent>|<time>|<child>|<child>", so the admin page can count them.
type SentReminder = { email: string; at: number; children: string[] };
const historyKey = (r: Reminder, at: number) =>
  `${r.email}|${at}|${Array.from(new Set([...r.forms, ...r.balances].map((x) => normalizeChildName(x.camper)))).join("|")}`.toLowerCase();

export async function reminderHistory(): Promise<SentReminder[]> {
  const found: SentReminder[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await log().select("email").like("email", "%|%").order("email").range(from, from + 499);
    if (error) throw new Error(error.message);
    for (const row of data) {
      const [email, at, ...children] = row.email.split("|");
      found.push({ email, at: Number(at), children });
    }
    if (data.length < 500) return found;
  }
}

/** Reminders about one child, for the summer they're signed up for (September to August). */
export const remindersAbout = (history: SentReminder[], student: { name: string; emails: string[] }, year: number | null) =>
  history.filter((h) => student.emails.includes(h.email) && h.children.includes(normalizeChildName(student.name).toLowerCase())
    && (!year || (h.at >= Date.UTC(year - 1, 8, 1) && h.at < Date.UTC(year, 8, 1)))).sort((a, b) => a.at - b.at);

async function plan(stripe: Stripe, fresh: boolean, anytime = false) {
  const [{ data }, answers, sent, users] = await Promise.all([loadEveryone(stripe, fresh), loadFormAnswers(dbAsServer()), lastReminders(), listUsers()]);
  // Without the sheet, families who paid by Zelle or check would be chased.
  if (!data.sheet.loaded) throw new Error("the tracker sheet couldn't be opened");
  const optedOut = new Set(users.filter((u) => u.app_metadata?.reminders_off === true).map((u) => u.email?.toLowerCase()));
  const reminders = planReminders(data, answers, sent, Date.now(), new Map(users.map((u) => [u.email?.toLowerCase() ?? "", String(u.user_metadata?.full_name ?? u.user_metadata?.name ?? "")])), anytime);
  const isOff = (r: Reminder) => optedOut.has(r.email.toLowerCase());
  return { everyone: data, due: reminders.filter((r) => !isOff(r)), off: reminders.filter(isOff) };
}

/** `taken`: another copy of the server, or another admin, just sent it. */
async function sendOne(r: Reminder, siteUrl: string): Promise<"sent" | "taken" | "failed"> {
  // Claim it: if somebody else got here first, the row no longer holds the
  // time we read, and nothing is updated.
  const before = r.lastSentAt;
  const now = Date.now();
  const made = await log().upsert({ email: r.email }, { onConflict: "email", ignoreDuplicates: true });
  const claim = log().update({ last_sent_at: new Date(now).toISOString() }).eq("email", r.email);
  const { data: claimed, error } = await (before ? claim.eq("last_sent_at", before) : claim.is("last_sent_at", null)).select("email");
  if (made.error || error) throw new Error((made.error ?? error)!.message);
  if (!claimed.length) return "taken";

  const { subject, html } = reminderEmail(r, siteUrl);
  if (!(await sendRawEmail(r.email, subject, html, { brevoOnly: true, replyTo: CAMP_EMAIL, copyTo: CAMP_EMAIL }))) {
    await log().update({ last_sent_at: before }).eq("email", r.email);
    return "failed";
  }
  const counted = await log().insert({ email: historyKey(r, now), last_sent_at: new Date(now).toISOString() });
  if (counted.error) console.error("[reminders] sent, but not counted:", counted.error.message);
  return "sent";
}

export const siteAddress = () => process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
const remindersOff = () => process.env.FORM_REMINDERS === "off";

/** The evening run: sends as many as today's email limit leaves room for. The rest wait for tomorrow. */
export async function sendReminders(stripe: Stripe): Promise<void> {
  const siteUrl = siteAddress();
  if (remindersOff() || !siteUrl) return;
  try {
    const { due } = await plan(stripe, true);
    if (!due.length) return;
    const room = await roomTonight();
    let sent = 0;
    for (const r of due.slice(0, room)) {
      const result = await sendOne(r, siteUrl);
      if (result === "taken") continue;
      if (result === "failed") break; // probably the limit; try again tomorrow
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
  const waiting = (await plan(stripe, false)).due.length;
  if (process.env.NODE_ENV !== "production") return { waiting, room: null, problem: "Reminder emails only go out from the live website." };
  if (remindersOff()) return { waiting, room: null, problem: "Reminder emails are turned off in Railway (FORM_REMINDERS)." };
  if (!siteAddress()) return { waiting, room: null, problem: "Reminder emails are off until APP_BASE_URL is set in Railway." };
  try {
    return { waiting, room: await roomTonight(), problem: null };
  } catch {
    return { waiting, room: null, problem: "Brevo didn't accept the website's key, so reminder emails can't go out. Put a new Brevo API key in Railway." };
  }
}

/** Why a reminder can't go out, in words for the admin page. */
export class CantRemind extends Error {}

/**
 * The admin page's "Send a reminder": what this student is missing, whether or
 * not one is due. Like the nightly ones, it covers the parent's other children
 * too. `send` false only says what would go to whom.
 */
export async function remindNow(stripe: Stripe | null, studentId: string, send: boolean): Promise<{ to: string; missing: string[] }[]> {
  const siteUrl = siteAddress();
  if (!stripe || !hasSupabaseKeys() || process.env.NODE_ENV !== "production") throw new CantRemind("Reminder emails only go out from the live website.");
  if (!siteUrl) throw new CantRemind("Reminder emails are off until APP_BASE_URL is set in Railway.");
  // Fresh when asking, so nobody who just paid is chased; sending follows moments later.
  const { everyone, due, off } = await plan(stripe, !send, true);
  const student = groupStudents(everyone).find((s) => s.id === studentId);
  if (!student) throw new CantRemind("That student isn't on record any more. Press Check again.");
  const name = normalizeChildName(student.name);
  const theirs = (r: Reminder) => student.emails.includes(r.email) && [...r.forms, ...r.balances].some((x) => normalizeChildName(x.camper) === name);
  const mine = due.filter(theirs);
  if (!mine.length) {
    if (off.some(theirs)) throw new CantRemind("This parent turned reminder emails off, so it wasn't sent. You can still email them yourself.");
    if (student.weeks.every((w) => w.status === "form_only")) throw new CantRemind(`${student.name} hasn't paid for a week yet, so there's nothing to remind them about. You can email them yourself.`);
    throw new CantRemind(`${student.name} isn't missing any forms or payments for an upcoming week.`);
  }
  if (send) {
    if (mine.some((r) => r.lastSentAt && Date.now() - Date.parse(r.lastSentAt) < 2 * 60_000)) throw new CantRemind("A reminder was sent to this parent a moment ago.");
    if ((await emailsLeftToday()) < mine.length * 2 + 10) throw new CantRemind("Today's email limit is nearly used up. Try again tomorrow.");
    for (const r of mine) {
      const result = await sendOne(r, siteUrl);
      if (result === "taken") throw new CantRemind("A reminder was sent to this parent a moment ago.");
      if (result === "failed") throw new CantRemind(`The email to ${r.email} couldn't be sent. Please try again.`);
    }
  }
  return mine.map((r) => ({
    to: r.email,
    missing: [...r.forms.flatMap((f) => f.forms.map((t) => `${f.camper}: ${t}`)), ...r.balances.map((b) => `${b.camper}: ${dollars(b.cents)} for ${b.week}`)],
  }));
}

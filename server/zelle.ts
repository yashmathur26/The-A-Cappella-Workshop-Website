import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import express, { type Express } from "express";
import type Stripe from "stripe";
import { z } from "zod";
import type { AdminStudent, AdminWeek, AdminZelle, ZelleOrder, ZellePart, ZellePayment, ZelleTo } from "@shared/admin";
import { properName } from "@shared/names";
import { findWeek, settings } from "@shared/site-settings";
import { forgetEveryone, groupStudents, loadEveryone } from "./admin-data";
import { sameOrigin } from "./auth";
import { getWeekFullPriceCents, normalizeChildName } from "./balance";
import { sendRawEmail } from "./brevo";
import { CAMP_EMAIL, escapeHtml, letterPage, link, SITE, text } from "./email-layout";
import { expensesSoon, sheetsApi, updateExpenses, withSheets, type StudentWeek } from "./expenses";
import { addZelle, cardNotIn, findWeekTab, levelOf, readWeekTab, samePerson, type ZelleIn } from "./expenses-plan";
import { sameParent } from "./families";
import { SheetAccessError, spreadsheetId, type SheetRequest } from "./google-sheets";
import { limitPerVisitor } from "./rate-limit";
import { recordProblem } from "./site-problems";
import { allFormLinks } from "./site-settings";
import { dbAsServer, hasSupabaseKeys } from "./supabase";
import { zelleScript } from "./zelle-script";

/**
 * Zelle payments, read from the bank's emails by a script in the workshop's
 * Gmail, and typed onto the week's tab of the expenses sheet, where Zelle has
 * always been kept. The website does that by itself only when Gmail vouches for
 * the email, the amount is exact, and either the note is the one from a
 * "Pay with Zelle" page or the names fit one family and no other. An admin
 * confirms the rest.
 */

// --- Reading the bank's email ---------------------------------------------

const emailSchema = z.object({
  id: z.string().regex(/^[\w-]{1,100}$/), from: z.string().max(500), subject: z.string().max(1000),
  at: z.number().int().positive().max(8e15), proof: z.string().max(3000), text: z.string().max(5000),
});
export type BankEmail = z.infer<typeof emailSchema>;
type Stored = Pick<ZellePayment, "payer" | "cents" | "note" | "sentAt" | "trusted" | "parts" | "by"> & { emailId: string };

/** Null when it isn't laid out the way the website knows. */
export function readBankEmail(e: BankEmail): Stored | null {
  const found = e.subject.replace(/\s+/g, " ").trim().match(/^(.{1,100}?) (?:sent|paid) you (\$[\d,]+(?:\.\d\d)?)\b/i);
  const cents = found ? Math.round(Number(found[2].replace(/[$,]/g, "")) * 100) : 0;
  if (!found || !cents) return null;
  const lines = e.text.split(/\r?\n/).map((l) => l.replace(/[*<>]/g, "").replace(/\s+/g, " ").trim()).filter((l) => l && !/^\[.*\]$/.test(l));
  // What the parent typed comes right after the amount.
  const after = lines.slice(lines.findIndex((l) => l.includes(found[2])) + 1);
  const end = after.findIndex((l) => /^(view your balance|please allow|money to deposit|bank of america)/i.test(l));
  const note = lines.some((l) => l.includes(found[2])) && end > 0 ? after.slice(0, end).join(" ").slice(0, 300) : "";
  // Anyone can write "Bank of America" in an email; Gmail checks who really sent it.
  const trusted = /^\s*mx\.google\.com;/i.test(e.proof) && /\bdmarc=pass\b[^;]*header\.from=([\w-]+\.)*bankofamerica\.com\b/i.test(e.proof)
    && /@([\w-]+\.)*bankofamerica\.com>?$/i.test(e.from.trim());
  return { emailId: e.id, payer: found[1], cents, note, sentAt: new Date(e.at).toISOString(), trusted, parts: [], by: "" };
}

// --- Keeping them ----------------------------------------------------------

// Kept in the problems table under kinds of their own, so nobody has to run
// another database script. `message` is how far along it is.
type Kind = "zelle" | "zelle_order" | "zelle_to";
type Row = { kind: Kind; fingerprint: string; message: string; detail: string; last_seen: string };
const memory = new Map<string, Row>(); // while Supabase isn't connected
const table = () => dbAsServer().from("site_problems");
const COLUMNS = "kind, fingerprint, message, detail, last_seen";
const idOf = (emailId: string) => createHash("sha256").update(`zelle|${emailId}`).digest("hex").slice(0, 32);

/** One already here stays as it is, so the same email can be passed on any number of times. */
async function addRows(kind: Kind, found: { id: string; detail: object }[]): Promise<void> {
  const rows = found.map((r): Row => ({ kind, fingerprint: r.id, message: "new", detail: JSON.stringify(r.detail), last_seen: new Date().toISOString() }));
  if (!hasSupabaseKeys()) return rows.forEach((r) => { if (!memory.has(r.fingerprint)) memory.set(r.fingerprint, r); });
  if (!rows.length) return;
  const { error } = await table().upsert(rows.map((r) => ({ ...r, email: "", fixed: true })), { onConflict: "fingerprint,email", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

async function allRows(kind: Kind): Promise<Row[]> {
  if (!hasSupabaseKeys()) return Array.from(memory.values()).filter((r) => r.kind === kind);
  const rows: Row[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await table().select(COLUMNS).eq("kind", kind).order("fingerprint").range(from, from + 499);
    if (error) throw new Error(error.message);
    rows.push(...(data as Row[]));
    if (data.length < 500) return rows;
  }
}

/** Changes one only if it's still how we last saw it, so it can't be recorded twice at once. */
async function move(row: Row, message: string, detail = row.detail): Promise<Row | null> {
  const next = { message, detail, last_seen: new Date().toISOString() };
  if (!hasSupabaseKeys()) {
    const now = memory.get(row.fingerprint);
    if (now?.last_seen !== row.last_seen || now.message !== row.message) return null;
    memory.set(row.fingerprint, { ...row, ...next });
    return { ...row, ...next };
  }
  const { data, error } = await table().update(next).eq("kind", row.kind).eq("fingerprint", row.fingerprint).eq("message", row.message).eq("last_seen", row.last_seen).select(COLUMNS);
  if (error) throw new Error(error.message);
  return (data[0] as Row | undefined) ?? null;
}

// --- Where parents send it -------------------------------------------------

let sendTo: { value: ZelleTo | null; at: number } | null = null;
/** The workshop's own email unless an admin changed it. Null when an admin emptied it, which hides Zelle. */
export async function zelleTo(maxAgeMs = 60_000): Promise<ZelleTo | null> {
  if (!sendTo || Date.now() - sendTo.at > maxAgeMs) {
    const [row] = await allRows("zelle_to");
    const value: ZelleTo = row ? JSON.parse(row.detail) : { address: CAMP_EMAIL, name: "" };
    sendTo = { value: value.address ? value : null, at: Date.now() };
  }
  return sendTo.value;
}
export const toSchema = z.object({
  address: z.string().trim().max(100).refine((a) => !a || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a) || /^[\d\s()+.-]{10,20}$/.test(a), "Enter the email or phone number you use for Zelle."),
  name: z.string().trim().max(100),
});
export async function saveZelleTo(to: ZelleTo): Promise<void> {
  await addRows("zelle_to", [{ id: "zelle-to", detail: to }]);
  const [row] = await allRows("zelle_to");
  await move(row, "new", JSON.stringify(to));
  sendTo = null;
}

// --- "Pay with Zelle" ------------------------------------------------------

type Order = {
  id: string; /** What goes in the note: the student's name, like "AVA EXAMPLE", or "2 AVA EXAMPLE" when another family has one too. Older ones are like "K7M4". */ code: string; /** The account it belongs to first, then what was typed on the form. */ emails: string[];
  /** From their account and the form. */ parents: string[];
  childName: string; weeks: { weekId: string; label: string; childName: string; cents: number; full: boolean; /** The real price of a practice week. */ worth?: number }[];
  cents: number; promo: string; balance: boolean; practice: boolean; at: string;
  /** Worked out, not saved: another family has a student with this name. */ shared?: boolean;
};
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ", DIGITS = "23456789"; // none that look alike
const tokens = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f'’`.]/g, "").toUpperCase().match(/[A-Z0-9]+/g) ?? [];
const isName = (code: string) => code.includes(" ");
const nameIn = (code: string) => code.replace(/^\d+ /, "");
const sameFamily = (a: Pick<Order, "emails">, b: Pick<Order, "emails">) => a.emails.some((e) => b.emails.includes(e));
/** First and last name, with a number in front if another family's student has the same one. */
function codeFor(order: Order, all: Order[]): string {
  const name = noteNameOf(order);
  // One name alone, or one in letters a bank may not allow, isn't enough to go by.
  if (!isName(name)) for (;;) {
    const code = [LETTERS, DIGITS, LETTERS, DIGITS].map((from) => from[randomInt(from.length)]).join("");
    if (!all.some((o) => o.code === code)) return code;
  }
  const same = all.filter((o) => isName(o.code) && nameIn(o.code) === name);
  const ours = same.find((o) => sameFamily(o, order));
  if (ours) return ours.code;
  for (let n = 1; ; n++) { const code = n === 1 ? name : `${n} ${name}`; if (!same.some((o) => o.code === code)) return code; }
}
/** Names in older ones may be as they were typed. */
function readOrder(row: Row): Order {
  const order = JSON.parse(row.detail) as Order;
  return { ...order, childName: properName(order.childName), weeks: order.weeks.map((w) => ({ ...w, childName: properName(w.childName) })) };
}
export async function ordersNow() {
  const all = (await allRows("zelle_order")).map((row) => ({ row, order: readOrder(row), paid: row.message === "paid", /** Taken off their account page. If the money comes anyway, it still counts. */ hidden: row.message === "hidden" }));
  for (const { order } of all) if (isName(order.code)) order.shared = all.some((o) => isName(o.order.code) && nameIn(o.order.code) === nameIn(order.code) && !sameFamily(o.order, order));
  return all;
}

/** Practice weeks are free, so trying this out asks for $1 in all. The sheet still gets the real price. */
function practicePrices(weeks: Order["weeks"]): Order["weeks"] {
  // A week that a code made free stays free.
  const paying = weeks.filter((w) => w.cents > 0), each = Math.floor(100 / paying.length);
  return weeks.map((w) => ({ ...w, worth: w.cents, cents: !w.cents ? 0 : w === paying[0] ? 100 - each * (paying.length - 1) : each }));
}

/** Pressing the button again for the same thing opens the same page. Gives the page's id. */
export async function startZelleOrder(wanted: Omit<Order, "id" | "code" | "cents" | "at">): Promise<string> {
  wanted = { ...wanted, childName: properName(wanted.childName), weeks: wanted.weeks.map((w) => ({ ...w, childName: properName(w.childName) })) };
  const weeks = wanted.practice ? practicePrices(wanted.weeks) : wanted.weeks;
  const order = { ...wanted, emails: Array.from(new Set(wanted.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))), weeks, cents: weeks.reduce((t, w) => t + w.cents, 0) };
  const same = (o: Order) => JSON.stringify([o.emails, o.childName, o.weeks, o.promo, o.balance]) === JSON.stringify([order.emails, order.childName, order.weeks, order.promo, order.balance]);
  const all = await ordersNow();
  const had = all.find((o) => !o.paid && same(o.order));
  if (had) {
    // Their spot is held again from now.
    await move(had.row, "new");
    return had.order.id;
  }
  const id = randomBytes(10).toString("hex"), at = new Date().toISOString();
  const code = codeFor({ ...order, id, at, code: "" }, all.map((o) => o.order));
  await addRows("zelle_order", [{ id, detail: { ...order, id, code, at } }]);
  return id;
}

/** Who it's for, in capitals, and only letters any bank allows in a note. */
const noteNameOf = (o: Order) => Array.from(new Set(o.weeks.map((w) => w.childName.replace(/['’`.]/g, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z]+/g, " ").trim()).filter(Boolean))).join(" and ").toUpperCase();
const forParent = (order: Order, paid: boolean, to: ZelleTo): ZelleOrder => ({
  id: order.id, code: order.code, noteName: isName(order.code) ? "" : noteNameOf(order), to, cents: order.cents, childName: order.childName, promo: order.promo, paid, arrived: paid, email: order.emails[0], balance: order.balance, practice: order.practice,
  weeks: order.weeks.map(({ label, cents, full }) => ({ label, cents, full })),
});
/** Only the family it belongs to can open it. */
export async function zelleOrders(email: string, id?: string): Promise<ZelleOrder[]> {
  const to = await zelleTo();
  if (!to) return [];
  const arrived = await arrivedOrders();
  const found = (await ordersNow()).filter((o) => o.order.emails[0] === email && (id ? o.order.id === id : !o.paid && !o.hidden && !arrived.has(o.order.id)))
    .sort((a, b) => b.order.at.localeCompare(a.order.at)).map((o) => forParent(o.order, o.paid, to));
  if (id && found[0] && !found[0].paid) {
    found[0].arrived = arrived.has(id);
    watch(id, found[0].arrived);
    if (!found[0].arrived) found[0].nextCheckMs = nextCheckMs();
  }
  return found;
}

/** When the script in Gmail last started. It does that every minute, and looks more often in between while a parent is paying. */
let scriptRanAt = 0;
/** Nothing when the script is late, so the page doesn't promise a check that isn't coming. */
function nextCheckMs(): number | undefined {
  const left = scriptRanAt + 60_000 - Date.now();
  return left > -30_000 ? Math.max(0, left) : undefined;
}

/**
 * The bank's email is here. Writing it on the sheet takes a little longer, and the
 * parent needn't wait for that. Only with the exact note from the page: a looser fit
 * waits until it's recorded, since more is checked then.
 */
async function arrivedOrders(): Promise<Set<string>> {
  const [rows, orders] = await Promise.all([allRows("zelle"), ordersNow()]);
  const all = orders.map((o) => o.order), waiting = orders.filter((o) => !o.paid).map((o) => o.order);
  const recent = rows.map((r) => ({ r, p: JSON.parse(r.detail) as Stored })).filter(({ p }) => p.trusted && Date.now() - Date.parse(p.sentAt) < RECENT_MS);
  const coming = recent.filter(({ r }) => r.message === "new" || r.message === "saving").flatMap(({ p }) => ordersFor(p, all, waiting).slice(0, 1).filter((o) => hasCode(p, o)));
  // Just recorded counts too, since the order is marked paid a moment later. Only the order it
  // paid for: the rest of a deposit can be for the same amount, with the same note.
  const recorded = recent.filter(({ r }) => r.message === "confirmed" && Date.now() - Date.parse(r.last_seen) < 60_000)
    .flatMap(({ p }) => waiting.filter((o) => hasCode(p, o) && !o.balance && o.cents === p.cents && o.weeks.every((w) => p.parts.some((x) => x.weekId === w.weekId && x.full === w.full))));
  return new Set([...coming, ...recorded].map((o) => o.id));
}
/**
 * Weeks this parent just paid for that may not be on the sheet yet, so their
 * forms can open right away. Ones recorded in the last 10 minutes are included,
 * in case the sheet was read just before.
 */
export async function justPaidWeeks(email: string): Promise<{ childName: string; weekId: string; cents: number; full: boolean; at: string }[]> {
  const mine = (await ordersNow()).filter((o) => o.order.emails[0] === email && !o.order.balance);
  if (!mine.length) return [];
  const arrived = await arrivedOrders();
  return mine.filter((o) => (o.paid ? Date.now() - Date.parse(o.row.last_seen) < 10 * 60_000 : arrived.has(o.order.id)))
    .flatMap((o) => o.order.weeks.map((w) => ({ childName: w.childName, weekId: w.weekId, cents: w.worth ?? w.cents, full: w.full, at: o.order.at })));
}

// Pages open right now, so the script in Gmail knows when to look more often.
const watching = new Map<string, { first: number; last: number; sent: number }>();
function watch(id: string, arrived: boolean, sent = false) {
  if (arrived) return void watching.delete(id);
  const now = Date.now(), had = watching.get(id);
  watching.set(id, { first: had && now - had.last < 10 * 60_000 ? had.first : now, last: now, sent: sent ? now : had?.sent ?? 0 });
}
/** `hurry`: a parent is paying this minute. `look`: one had the page open in the last 10 minutes. */
export function scriptShould(): { look: boolean; hurry: boolean } {
  const now = Date.now();
  Array.from(watching).forEach(([id, w]) => { if (now - w.last > 10 * 60_000) watching.delete(id); });
  const all = Array.from(watching.values());
  return { look: all.length > 0, hurry: all.some((w) => now - w.sent < 3 * 60_000 || (now - w.last < 2 * 60_000 && now - w.first < 8 * 60_000)) };
}

/** The X on their account page, and its Undo. Nothing changes once it's paid. */
export async function hideZelleOrder(email: string, id: string, hide: boolean): Promise<boolean> {
  const found = (await ordersNow()).find((o) => o.order.id === id && o.order.emails[0] === email);
  if (!found || found.paid) return false;
  return found.hidden === hide || Boolean(await move(found.row, hide ? "hidden" : "new"));
}

/** How long a spot in a week with a limit is kept for a family who chose Zelle. */
const HOLD_MS = 3 * 24 * 60 * 60_000;
/** Spots being kept. Just after paying too, until the sheet has been read again. */
export async function zelleHolds(): Promise<{ weekId: string; email: string; childName: string }[]> {
  return (await ordersNow()).filter((o) => !o.order.balance && !o.hidden && Date.now() - Date.parse(o.row.last_seen) < (o.paid ? 10 * 60_000 : HOLD_MS))
    .flatMap((o) => o.order.weeks.map((w) => ({ weekId: w.weekId, email: o.order.emails[0], childName: o.order.childName })));
}
/** Zelle payments that are on the sheet. A student's id is "<year>|<email>|<name>". */
export async function zelleIn(): Promise<ZelleIn[]> {
  return (await allRows("zelle")).filter((r) => r.message === "confirmed").flatMap((r) => (JSON.parse(r.detail) as Stored).parts)
    .map((p) => ({ weekId: p.weekId, name: p.name, email: p.student.split("|")[1] ?? "", cents: p.cents }));
}
/** Promo codes used on paid Zelle sign-ups, for codes with a limit. */
export async function zelleCodeUses(): Promise<{ code: string; at: number; weekIds: string[] }[]> {
  return (await ordersNow()).filter((o) => o.paid && o.order.promo && !o.order.balance)
    .map((o) => ({ code: o.order.promo.toUpperCase(), at: Date.parse(o.order.at), weekIds: o.order.weeks.map((w) => w.weekId) }));
}

// --- Whose is it? ----------------------------------------------------------

type Student = Pick<AdminStudent, "id" | "name" | "emails" | "weeks">;
const says = (note: string, name: string) => ` ${tokens(note).join(" ")} `.includes(` ${name} `);
/** Is this the note from that order's page? */
function hasCode(p: Pick<Stored, "note" | "sentAt">, o: Order): boolean {
  // On its own, though the name may be stuck to the end of it.
  if (!isName(o.code)) return new RegExp(`(^|[^A-Z0-9])${o.code.split("").join("[ -]?")}(?![0-9])`, "i").test(p.note);
  // The same name could be on a payment from an earlier summer.
  if (Date.parse(p.sentAt) < Date.parse(o.at) - RECENT_MS) return false;
  // A number only counts at the start, since "week 2" could be in front of a name.
  if (/^\d/.test(o.code)) return `${tokens(p.note).join(" ")} `.startsWith(`${o.code} `);
  return !o.shared && says(p.note, o.code);
}
const lastOf = (words: string[]) => (words.length > 1 ? words[words.length - 1] : "");

/** How well the sender's name and note fit a family. 50 or more needs a full name. */
function nameScore(p: Pick<Stored, "payer" | "note">, childName: string, parents: string[]): number {
  const payer = wordsOf(p.payer), note = wordsOf(p.note.replace(/[^A-Za-z0-9\u00C0-\u024F\s'’-]/g, " ")), child = wordsOf(childName);
  const family = parents.some((x) => sameParent(x, p.payer)) ? 60 : lastOf(payer) && [child, ...parents.map(wordsOf)].some((w) => lastOf(w) === lastOf(payer)) ? 30 : 0;
  const named = child.length && note.includes(child[0]) ? (lastOf(child) && note.includes(lastOf(child)) ? 50 : 30) : 0;
  return family + named;
}

/**
 * What this was expected for: the note from the page and the exact amount, or
 * another note but the exact amount and a name that fits them and nobody else
 * who's waiting. More than one only when the same family owes that amount twice:
 * a child named in the note comes first, then whichever they chose first.
 */
export function ordersFor(p: Stored, all: Order[], waiting: Order[]): Order[] {
  const exact = waiting.filter((o) => o.cents === p.cents);
  if (all.some((o) => hasCode(p, o))) {
    const named = (o: Order) => Math.max(...o.weeks.map((w) => nameScore({ payer: "", note: p.note }, w.childName, [])));
    // A note that names one child is never used for another one.
    const names = all.some((o) => hasCode(p, o) && named(o));
    return exact.filter((o) => hasCode(p, o) && (!names || named(o))).sort((a, b) => named(b) - named(a) || b.code.length - a.code.length || a.at.localeCompare(b.at));
  }
  // Two families have this name and the number was left out, so the sender has to be a parent too.
  const enough = all.some((o) => o.shared && says(p.note, nameIn(o.code))) ? 110 : 1;
  const fits = exact.filter((o) => Date.parse(p.sentAt) > Date.parse(o.at) - RECENT_MS)
    .map((o) => ({ o, score: Math.max(...o.weeks.map((w) => nameScore(p, w.childName, o.parents))) })).filter((x) => x.score >= enough).sort((a, b) => b.score - a.score);
  return fits.length && fits[0].score !== fits[1]?.score ? [fits[0].o] : [];
}

/** Every parent's name on a family's forms and card payments. */
export function parentNames(people: { emails: string[]; parents: string[] }[]) {
  const names = new Map<string, string[]>();
  for (const p of people) for (const e of p.emails) names.set(e, [...(names.get(e) ?? []), ...p.parents]);
  return (s: Pick<AdminStudent, "emails">) => s.emails.flatMap((e) => names.get(e) ?? []);
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Without accents, and with each half of a hyphenated name on its own, since banks often drop those. */
const wordsOf = (s: string) => normalizeChildName(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[\s-]+/).filter(Boolean);
const owed = (w: AdminWeek) => (w.status === "form_only" ? getWeekFullPriceCents(w.weekId) : w.dueCents);
const byZelle = (w: AdminWeek) => /zelle/i.test(w.onSheet?.method ?? "");

/** "August 17-21 camp", "8/17" or "week 2". */
function noteNames(note: string, weekId: string, order: string[]): boolean {
  const start = findWeek(weekId)?.start;
  if (!start) return false;
  const [, month, day] = start.split("-").map(Number);
  const text = note.toLowerCase();
  return Array.from(text.matchAll(/\b([a-z]{3})[a-z]*\.? ?(\d{1,2})\b/g)).some((m) => MONTHS.indexOf(m[1]) === month - 1 && Number(m[2]) === day)
    || Array.from(text.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)).some((m) => Number(m[1]) === month && Number(m[2]) === day)
    || Number(text.match(/\bweek ?#?(\d)\b/)?.[1]) === order.indexOf(weekId) + 1;
}

/** The website's best guess, or nothing when it could be more than one student. */
export function guess(p: Pick<Stored, "payer" | "cents" | "note">, students: Student[], parentsOf: (s: Student) => string[]): { parts: ZellePart[]; already: boolean; /** A full name and the exact amount. */ sure: boolean } {
  const nobody = { parts: [], already: false, sure: false };
  // "Week 2" is the second week that summer.
  const summer = students[0]?.id.split("|")[0];
  const order = settings.camps.weeks.filter((w) => w.start.slice(0, 4) === summer).sort((a, b) => a.start.localeCompare(b.start)).map((w) => w.id);
  const options = students.flatMap((s) => {
    const who = nameScore(p, s.name, parentsOf(s));
    return !who ? [] : s.weeks.filter((w) => w.onSheet?.status !== "CANCELLED").map((w) => {
      const left = owed(w);
      const amount = left > 0 && left === p.cents ? 20 : w.status === "form_only" && p.cents === 15_000 ? 15 : left > 0 ? 5 : byZelle(w) && w.paidCents >= p.cents ? 8 : 0;
      const fits = amount + (noteNames(p.note, w.weekId, order) ? 20 : 0);
      return { s, w, who, left, amount, fits, score: who + fits };
    });
  }).sort((a, b) => b.score - a.score);
  const [best, next] = options;
  if (!best) return nobody;
  const part = (o: typeof best, cents: number): ZellePart => ({ student: o.s.id, name: o.s.name, weekId: o.w.weekId, cents, full: o.left > 0 ? cents >= o.left : true });
  // One payment for two weeks, or for brothers and sisters.
  const together = options.filter((o) => o.who === best.who && o.left > 0);
  if (together.length > 1 && !together.some((o) => o.left === p.cents) && together.reduce((t, o) => t + o.left, 0) === p.cents) return { parts: together.map((o) => part(o, o.left)), already: false, sure: best.who >= 50 };
  if (next?.score === best.score || (best.who < 60 && best.fits < 15)) return nobody;
  return { parts: [part(best, p.cents)], already: byZelle(best.w) && best.w.paidCents >= p.cents, sure: best.who >= 50 && best.amount >= 15 };
}

/** With the note from a family's page, only their own children are looked at, whoever sent it. */
function guessFor(p: Stored, students: Student[], parentsOf: (s: Student) => string[], orders: Order[]) {
  const emails = orders.filter((o) => hasCode(p, o)).flatMap((o) => o.emails);
  return emails.length ? guess(p, students.filter((s) => s.emails.some((e) => emails.includes(e))), () => [p.payer]) : guess(p, students, parentsOf);
}

/** The summers a payment could be for. From September on, people also pay for the next one. */
const summersOf = (sentAt: string) => { const at = new Date(sentAt); return at.getUTCMonth() >= 8 ? [at.getUTCFullYear(), at.getUTCFullYear() + 1] : [at.getUTCFullYear()]; };
const yearOf = (student: string) => Number(student.split("|")[0]);

let heardAt: string | null = null;
/** Whoever has this key could make up payments, so it's only ever shown to admins. */
const scriptKey = () => createHmac("sha256", process.env.SUPABASE_SECRET_KEY?.trim() || "preview").update("zelle emails").digest("hex");

/** The student an order is for, if they're on record. */
function studentFor(order: Order, week: Order["weeks"][number], students: Student[]) {
  const student = students.find((s) => s.weeks.some((w) => w.weekId === week.weekId) && s.emails.some((e) => order.emails.includes(e)) && samePerson(s, { name: week.childName, emails: order.emails }));
  return { student, week: student?.weeks.find((w) => w.weekId === week.weekId) };
}

/** The same, going only by what they picked on the website. */
function fromOrder(order: Order, { weekId, label, childName }: Order["weeks"][number]) {
  const year = findWeek(weekId)?.start.slice(0, 4);
  if (!year) return { student: undefined, week: undefined };
  return { student: { id: `${year}|${order.emails[0]}|${normalizeChildName(childName)}`, name: childName, emails: order.emails }, week: { weekId, label, status: "form_only" as const, dueCents: 0 } };
}

/** What made the website ask, for the admin page. */
function whyAsk(p: Stored, parts: ZellePart[], expected: Order | undefined, paid: Order[], students: Student[], parentsOf: (s: Student) => string[], sure: boolean): string {
  const sent = dollars(p.cents);
  const before = paid.find((o) => hasCode(p, o));
  if (!p.trusted) return "We couldn't tell if this email is really from the bank. Look for the payment in your bank app first.";
  if (expected && expected.cents !== p.cents) return `${expected.childName}'s family was asked for ${dollars(expected.cents)}, but sent ${sent}.`;
  if (parts.length === 1) {
    const week = students.find((s) => s.id === parts[0].student)?.weeks.find((w) => w.weekId === parts[0].weekId);
    const left = week ? owed(week) : 0;
    if (left > 0 && left !== p.cents && !(week!.status === "form_only" && p.cents === 15_000)) return `${parts[0].name} owes ${dollars(left)} for that week, but this is ${sent}.`;
    if (left <= 0 && before) return `${parts[0].name}'s payment was already added. This is another one with the same note, so they may have paid twice.`;
    if (left <= 0) return `${parts[0].name} doesn't owe anything for that week.`;
  }
  if (parts.length) return sure ? Date.now() - Date.parse(p.sentAt) < RECENT_MS ? "The website couldn't add this one by itself." : "This payment is more than 2 weeks old, so you may have already added it yourself." : "The name is close, but not an exact match.";
  if (before) return `This is from ${before.childName}'s family, but it isn't clear what it's for.`;
  const names = students.filter((s) => nameScore(p, s.name, parentsOf(s)) > 0).map((s) => s.name);
  if (!names.length) return `No parent or student is named ${p.payer}${p.note ? "" : ", and they didn't write a note"}.`;
  return names.length === 1 ? `This could be for ${names[0]}, but it isn't clear which week.` : `This could be for ${names.slice(0, 3).join(" or ")}.`;
}

export async function listZelle(year: number, students: Student[], parentsOf: (s: Student) => string[]): Promise<AdminZelle> {
  const [rows, orders, to] = await Promise.all([allRows("zelle"), ordersNow(), zelleTo(0)]);
  const open = orders.filter((o) => !o.paid);
  const payments = rows.flatMap((row): ZellePayment[] => {
    const p = JSON.parse(row.detail) as Stored;
    const { emailId, ...shown } = p;
    const isNew = row.message === "new" || row.message === "saving";
    if (p.parts.length ? !p.parts.some((x) => yearOf(x.student) === year) : !summersOf(p.sentAt).includes(year)) return [];
    const base = { ...shown, id: emailId, already: false, why: "", soon: false, unsure: row.message === "saving" && Date.now() - Date.parse(row.last_seen) > SAVING_MS };
    if (!isNew) return [{ ...base, status: row.message as "confirmed" | "ignored" }];
    const { sure, ...best } = guessFor(p, students, parentsOf, orders.map((o) => o.order));
    const coded = open.filter((o) => hasCode(p, o.order));
    const expected = ordersFor(p, orders.map((o) => o.order), open.map((o) => o.order))[0] ?? (!sure && coded.length === 1 ? coded[0].order : undefined);
    // Their first one was added from its own email, so this is another payment.
    if (orders.some((o) => o.paid && hasCode(p, o.order))) best.already = false;
    // They pressed "Pay with Zelle", so it's known who it's for even when the amount isn't right.
    const theirs = expected?.weeks.map((w) => ({ w, ...studentFor(expected, w, students) })) ?? [];
    if (expected && theirs.every((t) => t.student) && (theirs.length === 1 || p.cents === expected.cents)) {
      best.already = false;
      best.parts = theirs.map(({ w, student }) => ({ student: student!.id, name: student!.name, weekId: w.weekId, cents: theirs.length === 1 ? p.cents : w.cents, full: w.full && p.cents >= expected.cents }));
    }
    const clear = p.trusted && (expected ? p.cents === expected.cents : sure) && Date.now() - Date.parse(p.sentAt) < RECENT_MS;
    const soon = clear && !failed.has(row.fingerprint) && Date.now() - Date.parse(row.last_seen) < 30 * 60_000;
    return [{ ...base, ...best, status: "new", soon, why: soon ? "" : failed.get(row.fingerprint) ?? whyAsk(p, best.parts, expected, orders.filter((o) => o.paid).map((o) => o.order), students, parentsOf, sure) }];
  }).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return {
    payments, heardAt, to, prices: Object.fromEntries(students.flatMap((s) => s.weeks.map((w) => [w.weekId, getWeekFullPriceCents(w.weekId)]))),
    waiting: open.filter((o) => !o.hidden).filter((o) => o.order.weeks.some((w) => findWeek(w.weekId)?.start.startsWith(String(year)))).sort((a, b) => b.order.at.localeCompare(a.order.at))
      .map(({ order: o }) => ({ id: o.id, code: o.code, name: o.childName, email: o.emails[0], cents: o.cents, weeks: o.weeks.map((w) => w.label).join(" and "), at: o.at })),
    script: process.env.NODE_ENV === "production" && hasSupabaseKeys() ? zelleScript(scriptKey()) : null,
  };
}

// --- Putting it on the sheet -----------------------------------------------

/** Why it can't be saved, in words for the admin page. Nothing was changed. */
export class CantSave extends Error {}
/** They have no row on that week's tab. */
class NotOnTab extends CantSave {}
/** Their card payment's amount isn't on the row yet. It will be soon, so it's tried again. */
class CardNotIn extends CantSave {}
/** Google was asked to change the sheet and didn't say whether it did. */
class MaybeSaved extends CantSave {
  constructor() { super("Google didn't say whether that was saved. Look at the week's tab to see if the payment is there. If it isn't, try again in a few minutes."); }
}
const SAVING_MS = 3 * 60_000;

export const partsSchema = z.array(z.object({ student: z.string().min(1).max(500), weekId: z.string().min(1).max(100), cents: z.number().int().nonnegative(), full: z.boolean() })).min(1).max(8);
export type WantedPart = z.infer<typeof partsSchema>[number];
type SheetPart = { student: { id: string; name: string; emails: string[] }; week: Pick<AdminWeek, "weekId" | "label" | "onSheet" | "status">; cents: number; /** What goes on the sheet, when practicing. */ worth?: number; full: boolean; code?: string; email?: string; parent?: string; /** What the row should still say. Without it, an admin decided. */ expect?: "none" | "deposit" };

/** Types it onto the week tabs: all the parts, or none of them. */
export async function writeToSheet(parts: SheetPart[], year: number): Promise<void> {
  const id = spreadsheetId(allFormLinks()[year]?.tracker ?? "");
  if (!id) throw new CantSave(`There's no tracker sheet for Summer ${year} yet. Add it under Forms first.`);
  const requests: SheetRequest[] = [];
  try {
    const all = await sheetsApi.listTabs(id);
    for (const { student, week, expect, worth, ...payment } of parts) {
      const setting = settings.camps.weeks.find((w) => w.id === (week.onSheet?.movedToId ?? week.weekId));
      const info = setting && findWeekTab(all, setting);
      const view = info && readWeekTab((await sheetsApi.readTabs(id, [info]))[0]);
      if (!view) throw new CantSave(`The sheet has no tab the website can read for ${week.label}.`);
      const alike = view.people.filter((r) => samePerson(student, r));
      const sure = alike.filter((r) => r.emails.some((e) => student.emails.includes(e)));
      const rows = sure.length ? sure : alike;
      if (!rows.length) throw new NotOnTab(`${student.name} isn't on the ${view.tab.title} tab of the sheet yet. Add them, then try again.`);
      if (rows.length > 1) throw new CantSave(`${student.name} is on the ${view.tab.title} tab more than once, so type this one in yourself.`);
      // The row itself has the last word: what was loaded before can be out of date, and nothing may be counted twice.
      if (expect && levelOf(rows[0]) !== expect) throw new CantSave(`${student.name} is marked as paid on the ${view.tab.title} tab already, so this may be a second payment.`);
      const change = addZelle(view, rows[0], { ...payment, cents: worth ?? payment.cents });
      if (typeof change === "string") throw change === cardNotIn(rows[0].name, view.tab.title) ? new CardNotIn(change) : new CantSave(change);
      requests.push(...change);
    }
  } catch (err) {
    if (err instanceof CantSave) throw err;
    console.error("[zelle] sheet not read:", err instanceof Error ? err.message : err);
    throw new CantSave("The expenses sheet couldn't be opened, so nothing was changed. Please try again.");
  }
  try {
    await sheetsApi.changeSheet(id, requests);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    console.error("[zelle] sheet not changed:", why);
    if (err instanceof SheetAccessError || /^Google Sheets 4\d\d/.test(why)) throw new CantSave("Google didn't let the website change the sheet, so nothing was changed.");
    throw new MaybeSaved();
  }
}

/** Why the website couldn't add a clear payment by itself, until it's handled or the server restarts. */
const failed = new Map<string, string>();
const GONE = "Someone else just handled this payment. Reload the page.";

/** Claims the payment, writes it, and closes the order it was for. */
async function record(row: Row, parts: SheetPart[], by: string): Promise<void> {
  const payment = JSON.parse(row.detail) as Stored;
  const claimed = await move(row, "saving");
  if (!claimed) throw new CantSave(GONE);
  try {
    const write = () => withSheets(() => writeToSheet(parts, yearOf(parts[0].student.id)));
    await write().catch(async (err) => {
      if (!(err instanceof NotOnTab)) throw err;
      // They were kept off the sheet until their money came in.
      await updateExpenses(parts.map((p) => ({ weekId: p.week.weekId, name: p.student.name, emails: p.student.emails, parent: p.parent })));
      await write();
    });
  } catch (err) {
    // When it may have been saved it stays claimed, so it isn't tried again without somebody looking.
    if (!(err instanceof MaybeSaved)) await move(claimed, "new");
    throw err;
  }
  await finish(claimed, payment, parts, by);
}

async function finish(claimed: Row, payment: Stored, parts: SheetPart[], by: string): Promise<void> {
  const done: Stored = { ...payment, by, parts: parts.map((p) => ({ student: p.student.id, name: p.student.name, weekId: p.week.weekId, cents: p.cents, full: p.full })) };
  await move(claimed, "confirmed", JSON.stringify(done));
  forgetEveryone();
  expensesSoon();
  // Whoever was waiting to pay for exactly these weeks isn't any more. A deposit doesn't pay the rest.
  for (const o of await ordersNow()) {
    const covered = !o.paid && o.order.weeks.every((w) => parts.some((p) => p.week.weekId === w.weekId && (p.full || !o.order.balance) && p.student.emails.some((e) => o.order.emails.includes(e)) && samePerson(p.student, { name: w.childName, emails: o.order.emails })));
    if (covered && (await move(o.row, "paid"))) void thankParent(o.order, payment.cents);
  }
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
/** Written like the reminder emails. */
export function paidEmail(o: Pick<Order, "childName" | "weeks">, cents: number): { subject: string; html: string } {
  const labels = o.weeks.map((w) => w.label.replace(/, \d{4}$/, ""));
  const which = labels.every((l) => /^week \d/i.test(l)) ? labels.join(" and ") : `the ${labels.join(" and ")} week${labels.length > 1 ? "s" : ""}`;
  const what = o.weeks.every((w) => !w.full) ? "Zelle deposit" : "Zelle payment";
  return {
    subject: `We received your payment for ${o.childName}`,
    html: letterPage(
      text("Hi,") + text(`We received your ${dollars(cents)} ${what} for ${escapeHtml(o.childName)} for ${escapeHtml(which)}.`)
        + text(`You can see your payments and fill in camp forms ${link("on your account page", `${SITE}/dashboard`)}.`)
        + text(`If you have any questions, just reply to this email or write to us at ${link(CAMP_EMAIL, `mailto:${CAMP_EMAIL}`)}.`)
        + text("Best,<br>The A Cappella Workshop"),
      "You're getting this because you paid for camp with Zelle.",
    ),
  };
}
async function thankParent(o: Order, cents: number): Promise<void> {
  const { subject, html } = paidEmail(o, cents);
  const sent = await sendRawEmail(o.emails[0], subject, html, { brevoOnly: true, replyTo: CAMP_EMAIL }).catch(() => false);
  if (!sent) console.error("[zelle] payment recorded, but the parent's email wasn't sent");
}

export async function confirmZelle(emailId: string, wanted: WantedPart[], students: Student[], by: string): Promise<void> {
  const row = (await allRows("zelle")).find((r) => r.fingerprint === idOf(emailId));
  const stuck = row?.message === "saving" && Date.now() - Date.parse(row.last_seen) > SAVING_MS;
  if (!row || (row.message !== "new" && !stuck)) throw new CantSave(GONE);
  const payment = JSON.parse(row.detail) as Stored;
  if (wanted.reduce((t, p) => t + p.cents, 0) !== payment.cents) throw new CantSave(`The amounts have to add up to ${dollars(payment.cents)}.`);
  if (new Set(wanted.map((p) => `${p.student}|${p.weekId}`)).size !== wanted.length) throw new CantSave("The same week is listed twice.");
  if (new Set(wanted.map((p) => yearOf(p.student))).size > 1) throw new CantSave("Both weeks have to be in the same summer.");
  const orders = (await ordersNow()).filter((o) => hasCode(payment, o.order));
  const parts = wanted.map((p): SheetPart => {
    const student = students.find((s) => s.id === p.student);
    const week = student?.weeks.find((w) => w.weekId === p.weekId);
    if (!student || !week) throw new CantSave("That student or week isn't on record any more. Reload the page.");
    const theirs = orders.filter((o) => student.emails.some((e) => o.order.emails.includes(e)));
    const weekOf = (o: Order) => o.weeks.find((w) => w.weekId === p.weekId && samePerson(student, { name: w.childName, emails: o.emails }));
    const order = theirs.find((o) => !o.paid && weekOf(o.order))?.order;
    const asked = order && weekOf(order);
    return { student, week, cents: p.cents, worth: asked?.cents === p.cents ? asked.worth : undefined, full: p.full, code: order?.promo, email: theirs[0]?.order.emails[0] };
  });
  await record(row, parts, by);
}

/** "Not for camp", or already typed in by hand. Can be undone. */
export async function ignoreZelle(emailId: string, ignore: boolean, by: string): Promise<void> {
  const row = (await allRows("zelle")).find((r) => r.fingerprint === idOf(emailId));
  const open = row && (row.message === "new" || (row.message === "saving" && Date.now() - Date.parse(row.last_seen) > SAVING_MS));
  if (!row || (ignore ? !open : row.message !== "ignored") || !(await move(row, ignore ? "ignored" : "new", JSON.stringify({ ...JSON.parse(row.detail), by: ignore ? by : "" })))) throw new CantSave(GONE);
}

// --- By itself -------------------------------------------------------------

const BY_ITSELF = "the website";
const RECENT_MS = 14 * 24 * 60 * 60_000;
const RETRY_MS = 6 * 60 * 60_000;
const triedAt = new Map<string, number>();
let settling: Promise<void> | null = null;

/** Records payments that leave no doubt. Anything else is left for an admin. */
export function settleZelle(stripe: Stripe | null): Promise<void> {
  settling ??= settle(stripe).catch((err) => console.error("[zelle] not recorded:", err instanceof Error ? err.message : err)).finally(() => { settling = null; });
  return settling;
}
async function settle(stripe: Stripe | null) {
  if (!stripe) return;
  const everyOrder = await ordersNow();
  const orders = everyOrder.filter((o) => !o.paid).map((o) => o.order);
  // Not old payments: those were typed in by hand, or an admin knows about them.
  const recent = (p: Stored) => Date.now() - Date.parse(p.sentAt) < RECENT_MS;
  const open = (await allRows("zelle")).filter((r) => r.message === "new").map((row) => ({ row, p: JSON.parse(row.detail) as Stored }))
    .filter(({ p }) => p.trusted && (recent(p) || everyOrder.some((o) => hasCode(p, o.order))));
  // Looked at again when somebody new chooses Zelle, and now and then in case their form came in late.
  const tryKey = (row: Row) => `${row.fingerprint}|${orders.map((o) => o.id).sort().join()}`;
  const ready = open.filter(({ row }) => Date.now() - (triedAt.get(tryKey(row)) ?? 0) > RETRY_MS);
  if (!ready.length) return;
  ready.forEach(({ row }) => triedAt.set(tryKey(row), Date.now()));
  await updateExpenses(); // so card deposits are already on it

  for (const { row, p } of ready.sort((a, b) => a.p.sentAt.localeCompare(b.p.sentAt))) {
    // Read again each time: the last one may have changed what's owed.
    const { people, ...everyone } = (await loadEveryone(stripe, false)).data;
    // Without the sheet, a week somebody already typed in as paid could look unpaid.
    if (!everyone.sheet.loaded) throw new Error("the tracker sheet couldn't be opened");
    const students = groupStudents({ people, ...everyone });
    const now = await ordersNow();
    const expected = ordersFor(p, now.map((o) => o.order), now.filter((o) => !o.paid).map((o) => o.order));
    let parts: SheetPart[] = [];
    for (const order of expected) {
      const found = order.weeks.map((w) => {
        const known = studentFor(order, w, students);
        // No form has this student's name or this week, but the money came with the exact note and amount from their page.
        return { w, ...(known.student || order.balance || !hasCode(p, order) ? known : fromOrder(order, w)) };
      });
      // Not if they've paid some other way since.
      if (found.every((f) => f.student && f.week && (order.balance ? f.week.dueCents > 0 : f.week.status === "form_only"))) {
        parts = found.map((f) => ({ student: f.student!, week: f.week!, cents: f.w.cents, worth: f.w.worth, full: f.w.full, code: order.promo, email: order.emails[0], parent: order.parents[0] }));
        break;
      }
    }
    // Maybe they paid without pressing the button. A second payment for a week that's paid fits nothing, so an admin looks at it.
    if (!expected.length) {
      const summers = summersOf(p.sentAt);
      const best = guessFor(p, students.filter((s) => summers.includes(yearOf(s.id))), parentNames(people), now.map((o) => o.order));
      if (best.sure) parts = best.parts.map((x) => { const student = students.find((s) => s.id === x.student)!; return { student, week: student.weeks.find((w) => w.weekId === x.weekId)!, cents: x.cents, full: x.full }; });
    }
    if (!parts.length) continue;
    try {
      await record(row, parts.map((x) => ({ ...x, expect: x.week.status === "deposit" ? "deposit" : "none" })), BY_ITSELF);
      console.log("[zelle] a payment was recorded");
    } catch (err) {
      if (err instanceof CardNotIn) triedAt.delete(tryKey(row));
      failed.set(row.fingerprint, err instanceof CantSave ? err.message : "The website couldn't add this one by itself.");
      console.error("[zelle] left for an admin:", err instanceof CantSave ? err.message.replace(/^.* (is on|isn't on|is marked)/, "A student $1").replace(/^Net for .* on the/, "Net on the") : err);
    }
  }
}

// --- Routes ----------------------------------------------------------------

export function registerZelleRoutes(app: Express, stripe: Stripe | null, whoIs: (req: express.Request, res: express.Response) => Promise<string | null | undefined>) {
  app.get("/api/zelle", async (_req, res) => { res.json({ on: Boolean(await zelleTo().catch(() => null)) }); });

  app.get("/api/parent/zelle", async (req, res) => {
    try {
      const email = await whoIs(req, res);
      if (!email) return res.status(401).json({ message: "Please sign in." });
      const id = typeof req.query.id === "string" ? req.query.id : undefined;
      res.set("Cache-Control", "private, no-store").json(await zelleOrders(email.toLowerCase(), id));
    } catch (err) {
      console.error("[zelle] not loaded:", err instanceof Error ? err.message : err);
      res.status(500).json({ message: "That couldn't be loaded. Please try again." });
    }
  });

  app.post("/api/parent/zelle/:id/hide", limitPerVisitor(60), express.json({ limit: "1kb" }), sameOrigin, async (req, res) => {
    try {
      const email = await whoIs(req, res);
      if (!email) return res.status(401).json({ message: "Please sign in." });
      if (!(await hideZelleOrder(email.toLowerCase(), req.params.id, req.body?.hide !== false))) return res.status(409).json({ message: "That payment just changed. Reload the page." });
      res.json({ ok: true });
    } catch (err) {
      console.error("[zelle] not hidden:", err instanceof Error ? err.message : err);
      res.status(500).json({ message: "That didn't work. Please try again." });
    }
  });

  // "I sent the payment". Nothing counts as paid until the bank's email comes.
  app.post("/api/parent/zelle/:id/sent", limitPerVisitor(60), sameOrigin, async (req, res) => {
    try {
      const email = await whoIs(req, res);
      if (!email) return res.status(401).json({ message: "Please sign in." });
      const [order] = await zelleOrders(email.toLowerCase(), req.params.id);
      if (order && !order.arrived) watch(order.id, false, true);
      res.json({ ok: true });
    } catch (err) {
      console.error("[zelle] not noted as sent:", err instanceof Error ? err.message : err);
      res.status(500).json({ message: "That didn't work. Please try again." });
    }
  });

  // From the script in the workshop's Gmail.
  app.post("/api/zelle/emails", limitPerVisitor(120), async (req, res) => {
    const given = Buffer.from(String(req.get("x-zelle-key") ?? "")), wanted = Buffer.from(scriptKey());
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return res.status(401).json({ message: "Wrong key" });
    const emails = z.array(emailSchema).max(50).safeParse(req.body?.emails);
    if (!emails.success) return res.status(400).json({ message: "Those emails couldn't be read" });
    try {
      const read = emails.data.map(readBankEmail);
      await addRows("zelle", read.flatMap((p) => (p ? [{ id: idOf(p.emailId), detail: p }] : [])));
      heardAt = new Date().toISOString();
      if (!emails.data.length) scriptRanAt = Date.now(); // each run starts by asking, with no emails
      if (read.some((p) => !p)) void recordProblem({ kind: "server", message: "A Zelle email from the bank couldn't be read. Check the workshop's inbox for a payment that isn't on the admin page.", page: "Zelle payments" });
      // Found theirs, so the script can rest.
      if (read.length) (await arrivedOrders()).forEach((id) => watching.delete(id));
      res.json({ ok: true, ...scriptShould() });
      void settleZelle(stripe);
    } catch (err) {
      console.error("[zelle] emails not saved:", err instanceof Error ? err.message : err);
      res.status(500).json({ message: "Zelle payments couldn't be saved" });
    }
  });
}

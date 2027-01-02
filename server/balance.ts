import Stripe from "stripe";
import { parse } from "csv-parse/sync";
import { DEPOSIT_DOLLARS } from "@shared/promo";
import { DEFAULT_CAMPS, findWeek, settings, weekLabel } from "@shared/site-settings";
import { allFormLinks } from "./site-settings";
import { findWeekTab, isOnSheet, readWeekTab } from "./expenses-plan";
import { listTabs, readTabs, sheetsAccount, spreadsheetId } from "./google-sheets";
import { IGNORED_SESSIONS } from "./ignored-sessions";
import { practiceAmounts, testAmounts, testSessions } from "./test-checkout";
import { tabSignups, type TabRow } from "./week-tabs";
import { properName } from "@shared/names";
import { getCampWeekLabel, getCampLocationName } from "@shared/camp-week-labels";

// ---------------------------------------------------------------------------
// Outstanding camp-balance lookup.
//
// The /pay-balance page needs to answer: "for this parent email, which camp
// weeks had a deposit paid but still owe the remaining balance?" The authoritative
// records for that live in TWO places, NOT in our local `registrations` table:
//
//   1. Stripe  — card deposits ($150/week + 3.6% fee). Weeks are in session metadata.
//   2. The tracker Google Sheet — the master registration form the admin marks
//      as DEPOSIT PAID / FULL PAID. This is the only record for parents who paid
//      their deposit by Zelle or check (not on Stripe).
//
// We reconcile both, keyed by (email, weekId), so a parent who appears in both
// sources is never double-counted.
// ---------------------------------------------------------------------------

const DEPOSIT_CENTS = DEPOSIT_DOLLARS * 100; // Flat $150 deposit per week (all locations).

/**
 * Reduce a child's name to initials for public display, e.g. "Maya Nistala" → "M.N."
 * Used so the balance page never exposes a full child name to whoever types an email.
 */
export function toInitials(name: string): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  return parts.map((p) => p[0].toUpperCase() + ".").join("");
}

/**
 * A week's price, for payments that didn't record it. Card payments do (see
 * prices_json), apart from those for the 2026 weeks, whose prices are fixed here
 * so that editing one can't change what a family already owes.
 */
export function getWeekFullPriceCents(weekId: string): number {
  const week = DEFAULT_CAMPS.weeks.find((w) => w.id === weekId) ?? findWeek(weekId);
  return Math.round((week?.price ?? 500) * 100);
}

/** The tracker sheet's link from the admin page, as a CSV download and as a page to open. */
export function sheetUrls(link: string): { csv: string; page: string } {
  const id = link.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1];
  const gid = link.match(/[?&#]gid=(\d+)/)?.[1] ?? "0";
  return { csv: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, page: `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${gid}` };
}

// Sheet date tokens (e.g. "August 3-7") → Lexington week ids.
const SHEET_DATE_TO_WEEK: Record<string, string> = {
  "july 27-31": "lex-wk1",
  "august 3-7": "lex-wk2",
  "august 10-14": "lex-wk3",
  "august 17-21": "lex-wk4",
  "august 24-28": "lex-wk5",
};

/** `years` are the summers this sheet is for; dates on it have no year. */
export function dateTokenToWeekId(token: string, years: number[]): string | null {
  const norm = token
    .toLowerCase()
    .replace(/[–—]/g, "-") // en/em dash → hyphen
    .replace(/,.*$/, "") // drop any trailing ", 2026"
    .replace(/\s+/g, " ")
    .trim();
  if (years.includes(2026) && SHEET_DATE_TO_WEEK[norm]) return SHEET_DATE_TO_WEEK[norm];
  // Weeks added on the admin page, newest first. The tracker sheet is Lexington's.
  const plain = (label: string) => label.toLowerCase().replace(/–/g, "-").replace(/,.*$/, "");
  return settings.camps.weeks
    .filter((w) => w.location === "lexington" && years.includes(Number(w.start.slice(0, 4))) && [weekLabel(w), ...(w.oldDates ?? []).map(weekLabel), w.oldName ?? ""].some((l) => plain(l) === norm))
    .sort((a, b) => b.start.localeCompare(a.start))[0]?.id ?? null;
}

/**
 * Read the sheet's PAYMENT column tolerantly. Handles the standard
 * "FULL PAID" / "DEPOSIT PAID" as well as reasonable variants ("Paid in full",
 * "Full Payment", "Deposit", casing/spacing differences). "NOT PAID" and blanks
 * classify as none. Full is checked first so "paid in full" never reads as deposit.
 */
export function classifyPayment(raw: string): "full" | "deposit" | "none" {
  const v = (raw ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  if (!v || v.includes("NOT PAID") || v.includes("UNPAID")) return "none";
  if (v.includes("FULL")) return "full";
  if (v.includes("DEPOSIT")) return "deposit";
  return "none";
}

export type BalanceItem = {
  /** Stable per-registration id ("<child>::<weekId>") — distinguishes two kids
   *  enrolled in the same week under one parent email. Used to target checkout. */
  id: string;
  /** The child this registration is for (one parent may enroll several). */
  studentName: string;
  weekId: string;
  weekLabel: string;
  locationName: string;
  fullPriceCents: number;
  depositPaidCents: number;
  balanceDueCents: number;
  /** Discount/promo code applied to this week's payment, if any. */
  discountCode?: string;
  /** Signed up for free while practising, so the balance is free too. */
  practice?: true;
};

/** A single child's week the parent has paid something toward — their record. */
export type HistoryItem = {
  id: string;
  studentName: string;
  weekId: string;
  weekLabel: string;
  locationName: string;
  fullPriceCents: number;
  amountPaidCents: number;
  status: "paid_in_full" | "deposit_paid";
  /** When this week was first signed up for, if known. */
  signedUpAt: string | null;
  /** Discount/promo code applied to this week's payment, if any. */
  discountCode?: string;
};

export type BalanceResult = {
  parentEmail: string;
  studentName: string;
  /** ISO date of the earliest deposit/registration we can find, or null. */
  signedUpAt: string | null;
  /** Where the outstanding info came from — useful for support/debugging. */
  source: "stripe" | "sheet" | "mixed" | "none";
  items: BalanceItem[];
  totalDueCents: number;
  hasBalance: boolean;
  /** Every week the parent has paid toward (full or deposit), for display. */
  history: HistoryItem[];
  totalPaidCents: number;
  /** False if the tracker sheet couldn't be read fresh, so Zelle/check payments may be missing. */
  sheetLoaded: boolean;
};

// Normalize a child's name for keying: drop apostrophes/periods, collapse inner
// whitespace, lower-case. So "Krish  Mathur" == "Krish Mathur" and
// "Beatrice O'Donnell" == "Beatrice ODonnell" map to one registration. We only
// strip punctuation that never distinguishes two real kids — NOT letters, so a
// genuine typo like "Adela" vs "Adlea" still stays separate (and gets fixed at
// the source) rather than risk merging real siblings.
export function normalizeChildName(name?: string): string {
  return (name ?? "")
    .trim()
    .replace(/['’`.]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

// A registration is a (child, week) pair — one parent email can hold several
// (multiple kids, and/or one kid across weeks). This key keeps them separate.
function regKey(name: string | undefined, weekId: string): string {
  return `${normalizeChildName(name)}::${weekId}`;
}

// True when b is a with exactly one pair of ADJACENT characters swapped, e.g.
// "adlea"↔"adela". A transposition is an unambiguous typo — real, different names
// essentially never differ by only a swap — so this won't merge real siblings
// (e.g. "ava"/"ada" or "jon"/"joan" are substitutions/insertions, not swaps).
function isSingleTransposition(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 4) return false;
  const diff: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  return (
    diff.length === 2 &&
    diff[1] === diff[0] + 1 &&
    a[diff[0]] === b[diff[1]] &&
    a[diff[1]] === b[diff[0]]
  );
}

// Are two already-normalized child names the same kid, spelled differently? We
// only accept unambiguous typos: identical after normalization (which already
// strips punctuation/whitespace/case, so "O'Donnell"=="ODonnell"), or a single
// adjacent letter transposition. Deliberately does NOT accept arbitrary edits,
// because siblings share a surname and would then look near-identical. Used only
// to reconcile a manual sheet spelling against a real Stripe payment — never to
// merge two independent Stripe payments — so real siblings are never combined.
export function namesLikelySame(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return isSingleTransposition(a, b);
}

export function safeParseArray(json: unknown): any[] {
  if (typeof json !== "string" || !json.trim()) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Fetch the full paid-session list fresh on every lookup, so a just-paid deposit
// shows up immediately. Volume is low (one page or two), so paginating live is fine.
async function getAllPaidSessions(stripe: Stripe): Promise<Stripe.Checkout.Session[]> {
  const all: Stripe.Checkout.Session[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 10; page++) {
    const resp = await stripe.checkout.sessions.list({
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    all.push(...resp.data);
    if (!resp.has_more || resp.data.length === 0) break;
    startingAfter = resp.data[resp.data.length - 1].id;
  }
  // A code can bring an order to $0, which Stripe completes without a payment.
  return all.filter((s) => !IGNORED_SESSIONS.has(s.id) && (s.payment_status === "paid" || (s.payment_status === "no_payment_required" && s.status === "complete")));
}

// The actual cents charged for each non-fee line item, in the same order as the
// session's items_json / balance_items_json — so amounts reflect any discount
// (e.g. a $1 "DOLLAR" code) rather than the sticker price. Excludes the
// "Processing Fee" line. Throws if Stripe can't be reached: a guess could ask a
// family for the wrong amount, or put it on the expenses sheet.
async function getNonFeeLineAmounts(stripe: Stripe, sessionId: string): Promise<number[]> {
  const li = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
  return li.data
    .filter((l) => !/processing fee/i.test(l.description ?? ""))
    .map((l) => l.amount_total ?? 0);
}

// How many cents were refunded on a session's payment (0 if none). A Stripe
// refund leaves the Checkout Session's payment_status as "paid" and records the
// refund only on the underlying charge — so this is the ONLY reliable signal
// that money was given back. Without it, a refunded deposit keeps counting as
// paid and the balance page under-charges the family (see the ashokn@ case).
async function getSessionRefundedCents(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
): Promise<number> {
  const pi = session.payment_intent;
  const piId = typeof pi === "string" ? pi : pi?.id;
  if (!piId) return 0;
  const charges = await stripe.charges.list({ payment_intent: piId, limit: 10 });
  return charges.data.reduce((sum, c) => sum + (c.amount_refunded ?? 0), 0);
}

// Non-fee (tuition) line amounts reduced by whatever was refunded. Refunds apply
// to the whole charge, so we assume the processing-fee portion comes back first
// and only reduce tuition once the refund exceeds the fee; any remaining refund
// is spread across the tuition lines proportionally. A full refund zeroes them.
async function refundAdjustedLineAmounts(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  nonFeeAmounts: number[],
): Promise<number[]> {
  const grossTuition = nonFeeAmounts.reduce((a, b) => a + b, 0);
  if (grossTuition <= 0) return nonFeeAmounts;
  const refunded = await getSessionRefundedCents(stripe, session);
  if (refunded <= 0) return nonFeeAmounts;
  const feeCents = Math.max(0, (session.amount_total ?? grossTuition) - grossTuition);
  const refundedTuition = Math.min(grossTuition, Math.max(0, refunded - feeCents));
  if (refundedTuition <= 0) return nonFeeAmounts;
  const keep = (grossTuition - refundedTuition) / grossTuition;
  return nonFeeAmounts.map((a) => Math.round(a * keep));
}

export function sessionEmail(s: Stripe.Checkout.Session): string {
  return (
    s.customer_details?.email ||
    (s.metadata?.parentEmail ?? "") ||
    ""
  )
    .trim()
    .toLowerCase();
}

// --- Tracker sheet ---
export type SheetRow = {
  /** Where it is in the rows it was read from, counting from 0. */
  at: number;
  emails: string[];
  weekIds: string[];
  payment: string; // normalized upper-case, e.g. "DEPOSIT PAID"
  studentName: string;
  parentName: string;
  parentEmail: string;
  studentEmail: string;
  code: string;
  notes: string;
  timestamp: string;
  /** The summer its sheet is for, when it's only one. */
  season: number | null;
  /** From a week's tab instead of the sign-up tab, with what's typed there. `movedTo`: the tab they're on, when it isn't the week they signed up for. */
  tab?: { status: string; method: string; netCents: number; movedTo?: string; movedToId?: string };
};

/** Who signed up whom, from one payment or one row on the sheet. */
export type SignupPerson = {
  child: string; parents: string[]; emails: string[];
  weekIds: string[]; /** From a card payment, not the sheet. */ card: boolean;
  /** Typed on the form by someone who then paid from their account's email. Never used to find or email anyone. */
  alsoEmails?: string[];
  /** The student's own, from the form. */ studentEmail?: string;
  /** For a row with no week on it. */ season: number | null;
};

// Retained only as a fallback if a fetch fails — never used to skip a fresh fetch.
const lastGood = new Map<string, { rows: SheetRow[]; tabs: TabRow[] }>();

/** Every summer's tracker sheet, read together: a parent's balance covers all of them. */
async function getSheetRows(): Promise<{ rows: SheetRow[]; tabs: TabRow[]; loaded: boolean }> {
  const sheets = new Map<string, number[]>();
  for (const [year, { tracker }] of Object.entries(allFormLinks())) {
    if (tracker) sheets.set(sheetUrls(tracker).csv, [...(sheets.get(sheetUrls(tracker).csv) ?? []), Number(year)]);
  }
  const all = await Promise.all(Array.from(sheets, ([csv, years]) => readSheet(csv, years)));
  return { rows: all.flatMap((s) => s.rows), tabs: all.flatMap((s) => s.tabs), loaded: all.length > 0 && all.every((s) => s.loaded) };
}

/** For the admin page: what's wrong with a tracker sheet link, or null. */
export async function trackerProblem(link: string): Promise<string | null> {
  const { csv } = sheetUrls(link);
  if ((await readSheet(csv, [])).loaded) return null;
  const account = sheetsAccount();
  if (!account) return 'The website can\'t read this sheet. Share it with "Anyone with the link", and copy the address of the tab with the sign-ups. It needs a "Student Name", "Email Address" and "Payment" column.';
  // A new form's sheet has no PAYMENT column yet; the website adds that itself.
  const cols = trackerColumns((await readPrivately(csv, []).catch(() => null))?.rows[0] ?? []);
  if (cols.student >= 0 && (cols.email >= 0 || cols.parentEmail >= 0)) return null;
  return `The website can't read this sheet. Press Share on the sheet, add ${account} as an Editor, and copy the address of the tab with the sign-ups. It needs a "Student Name" and "Email Address" column.`;
}

/** Which column is which on a sign-up sheet, by their headings. -1 when there isn't one. */
export function trackerColumns(headings: unknown[]) {
  const header = headings.map((h) => String(h).toLowerCase().trim());
  const exact = header.indexOf("payment");
  return {
    payment: exact >= 0 ? exact : header.findIndex((h) => h.startsWith("payment") && !h.includes("plan")),
    dates: header.findIndex((h) => h.includes("date(s)") || (h.includes("date") && h.includes("register"))),
    email: header.indexOf("email address"),
    parentEmail: header.findIndex((h) => h.includes("guardian email") || (h.includes("parent") && h.includes("email"))),
    student: header.findIndex((h) => h.includes("student name")),
    studentEmail: header.findIndex((h) => h.includes("student email")),
    parentName: header.findIndex((h) => h.includes("guardian name") || h.includes("parent name")),
    code: header.indexOf("referral code"),
    notes: header.findIndex((h) => h.includes("anything else")),
    timestamp: header.findIndex((h) => h.includes("timestamp")),
  };
}

/** The sign-ups on a sheet, or null when it isn't a sign-up sheet. */
export function parseTracker(rows: unknown[][], years: number[]): SheetRow[] | null {
  const col = trackerColumns(rows[0] ?? []);
  if (col.payment < 0 || col.student < 0 || (col.email < 0 && col.parentEmail < 0)) return null;
  const parsed: SheetRow[] = [];
  rows.forEach((r, at) => {
    const cell = (c: number) => (c >= 0 ? String(r[c] ?? "").trim() : "");
    if (at === 0 || !r.some((c) => String(c ?? "").trim())) return;
    const weekIds = cell(col.dates).split(",").map((t) => dateTokenToWeekId(t, years)).filter((w): w is string => !!w);
    parsed.push({
      at,
      emails: Array.from(new Set([cell(col.email), cell(col.parentEmail)].map((e) => e.toLowerCase()).filter(Boolean))),
      weekIds: Array.from(new Set(weekIds)),
      payment: cell(col.payment).toUpperCase(),
      studentName: properName(cell(col.student)),
      parentName: cell(col.parentName),
      parentEmail: cell(col.parentEmail).toLowerCase(),
      studentEmail: cell(col.studentEmail),
      code: cell(col.code),
      notes: cell(col.notes),
      timestamp: cell(col.timestamp),
      season: years.length === 1 ? years[0] : null,
    });
  });
  return parsed;
}

/** Through the website's own Google account, so the sheet doesn't have to be public. */
async function readPrivately(csv: string, years: number[]): Promise<{ rows: unknown[][]; tabs: TabRow[] } | null> {
  const id = spreadsheetId(csv);
  if (!sheetsAccount() || !id) return null;
  const gid = Number(csv.match(/[?&]gid=(\d+)/)?.[1] ?? 0);
  const all = await listTabs(id);
  const tracker = all.find((t) => t.id === gid);
  if (!tracker) return null;
  const weeks = settings.camps.weeks.filter((w) => isOnSheet(w) && years.includes(Number(w.start.slice(0, 4))))
    .flatMap((week) => { const info = findWeekTab(all, week); return info ? [{ week, info }] : []; });
  const [signups, ...tabs] = await readTabs(id, [tracker, ...weeks.map((w) => w.info)], true);
  return {
    rows: signups.rows,
    tabs: weeks.flatMap(({ week, info }, i) => (readWeekTab(tabs[i])?.people ?? []).map((row) => ({ weekId: week.id, title: info.title, year: Number(week.start.slice(0, 4)), row }))),
  };
}

async function readSheet(csv: string, years: number[]): Promise<{ rows: SheetRow[]; tabs: TabRow[]; loaded: boolean }> {
  const old = () => ({ rows: [], tabs: [], ...lastGood.get(csv), loaded: false });
  try {
    // Not shared with the website's account yet: the public link may still work.
    const read = await readPrivately(csv, years).catch((err) => {
      console.warn(`[balance] tracker sheet not read privately: ${err instanceof Error ? err.message : err}`);
      return null;
    });
    let rows = read?.rows;
    if (!rows) {
      // Cache-buster: Google's published CSV is CDN-cached (~5 min); a fresh query
      // string forces the newest copy so newly-added rows appear right away.
      const resp = await fetch(`${csv}&_cb=${Date.now()}`, { redirect: "follow", headers: { "cache-control": "no-cache" } });
      if (!resp.ok) {
        console.warn(`[balance] tracker sheet fetch failed: ${resp.status}`);
        return old();
      }
      let text = await resp.text();
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
      rows = parse(text, { skip_empty_lines: true, relax_column_count: true, trim: true }) as string[][];
    }
    // Google answers with a sign-in page, not an error, when a sheet is private.
    const parsed = parseTracker(rows, years);
    if (!parsed) return old();
    const good = { rows: parsed, tabs: read?.tabs ?? [] };
    lastGood.set(csv, good);
    return { ...good, loaded: true };
  } catch (err) {
    console.error("[balance] failed to load tracker sheet:", err);
    return old();
  }
}

type BalanceSources = { sessions: Stripe.Checkout.Session[]; sheet: { rows: SheetRow[]; loaded: boolean } };

export const loadSessions = async (stripe: Stripe) => [...(await getAllPaidSessions(stripe)), ...testSessions()];

/** Everything on record. `withTabs`: also what's typed on the week tabs. */
async function loadSources(stripe: Stripe, withTabs = true): Promise<BalanceSources> {
  const [sessions, { rows, tabs, loaded }] = await Promise.all([loadSessions(stripe), getSheetRows()]);
  return { sessions, sheet: { rows: withTabs && tabs.length ? [...rows, ...tabSignups(tabs, signupPeople(sessions, rows))] : rows, loaded } };
}

/** Every family on record, worked out exactly as their own balance page does it. */
export async function computeEveryone(stripe: Stripe, withTabs = true) {
  const sources = await loadSources(stripe, withTabs);
  const { sessions, sheet } = sources;
  const emails = Array.from(new Set([...sessions.map(sessionEmail), ...sheet.rows.flatMap((r) => r.emails)])).filter(Boolean);
  const results: BalanceResult[] = [];
  const queue = [...emails];
  // A few at a time, to stay well under Stripe's rate limit.
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let email = queue.shift(); email; email = queue.shift()) results.push(await computeOutstandingForEmail(stripe, email, sources));
  }));
  return { results, sheet, people: signupPeople(sessions, sheet.rows) };
}

function signupPeople(sessions: Stripe.Checkout.Session[], rows: SheetRow[]): SignupPerson[] {
  const people: SignupPerson[] = rows.map((r) => ({ child: r.studentName, parents: [r.parentName].filter(Boolean), emails: r.emails, weekIds: r.weekIds, card: false, studentEmail: r.studentEmail.toLowerCase(), season: r.season }));
  for (const s of sessions) {
    const md = s.metadata ?? {};
    const parents = [md.parentName, s.customer_details?.name].filter((n): n is string => Boolean(n));
    const byChild = new Map<string, string[]>();
    for (const i of [...safeParseArray(md.items_json), ...safeParseArray(md.balance_items_json)]) {
      const child = String(i?.student_name || i?.child_name || md.childName || "").trim();
      byChild.set(child, [...(byChild.get(child) ?? []), String(i?.week_id ?? "")].filter(Boolean));
    }
    byChild.forEach((weekIds, child) => people.push({
      child, parents, emails: [sessionEmail(s)].filter(Boolean), weekIds, card: true, season: null,
      ...(md.formEmail && { alsoEmails: [String(md.formEmail).trim().toLowerCase()] }),
    }));
  }
  return people;
}

/**
 * Compute outstanding deposit balances for a parent email by reconciling Stripe
 * and the tracker sheet. Never trusts client-supplied amounts.
 */
export async function computeOutstandingForEmail(
  stripe: Stripe,
  rawEmail: string,
  /** Already loaded, when looking up many families at once. */
  sources?: BalanceSources,
): Promise<BalanceResult> {
  const email = rawEmail.trim().toLowerCase();

  // Everything is keyed by registration (child + week), NOT by week alone, so a
  // parent who enrolls two kids in the same week gets two separate lines.
  const paidByKey = new Map<string, number>(); // regKey → ACTUAL cents paid (post-discount)
  const depositKeys = new Set<string>(); // regKey → paid as a deposit (not full)
  const settledKeys = new Set<string>(); // regKey → paid in full / balance settled
  const codeByKey = new Map<string, string>(); // regKey → discount/promo code used
  const discountByKey = new Map<string, number>(); // regKey → discount cents applied
  const nameByKey = new Map<string, string>(); // regKey → child display name
  const weekByKey = new Map<string, string>(); // regKey → weekId
  const priceByKey = new Map<string, number>(); // regKey → the week's price when they signed up
  const restByKey = new Map<string, number>(); // regKey → what was left to pay when the rest was paid by card
  const stripeKeys = new Set<string>(); // regKeys backed by a real Stripe payment
  const practiceKeys = new Set<string>(); // regKeys signed up for free while practising
  const realKeys = new Set<string>(); // regKeys with any order that wasn't practice
  const signedUpByCard = new Set<string>(); // regKeys whose deposit or full payment was made on Stripe, even if refunded
  let studentName = "";
  let signedUp: number | null = null;
  let sawStripe = false;
  let sawSheet = false;

  const noteSignup = (ms: number) => {
    if (Number.isFinite(ms) && (signedUp === null || ms < signedUp)) signedUp = ms;
  };
  const addPaid = (key: string, cents: number) =>
    paidByKey.set(key, (paidByKey.get(key) ?? 0) + cents);
  // Record the display name / week for a key the first time we see it.
  const signedByKey = new Map<string, number>();
  const noteReg = (key: string, name: string, weekId: string, at: number) => {
    if (Number.isFinite(at)) signedByKey.set(key, Math.min(at, signedByKey.get(key) ?? at));
    if (name && !nameByKey.has(key)) nameByKey.set(key, name);
    if (!weekByKey.has(key)) weekByKey.set(key, weekId);
  };

  // 1) Stripe — read the ACTUAL amount charged per week (reflects discounts) ---
  const { sessions, sheet } = sources ?? (await loadSources(stripe));
  const refundedKeys = new Set<string>(); // regKeys with a payment that was given back in full
  for (const s of sessions) {
    if (sessionEmail(s) !== email) continue;
    sawStripe = true;
    const md = s.metadata ?? {};
    if (md.childName && !studentName) studentName = md.childName;
    if (typeof s.created === "number") noteSignup(s.created * 1000);
    const appliedCode = (md.appliedCode || md.promoCode || md.referralName || "").trim();

    // Actual per-line amounts (excludes the processing fee), in metadata order,
    // netted against any refund so refunded money is never counted as paid.
    const testOrder = testAmounts(s.id);
    const grossAmounts = testOrder ?? (await getNonFeeLineAmounts(stripe, s.id));
    const amounts = testOrder ?? (await refundAdjustedLineAmounts(stripe, s, grossAmounts));

    if (md.paymentType !== "balance") {
      for (const it of safeParseArray(md.items_json)) if (it?.week_id) signedUpByCard.add(regKey(it.student_name || md.childName, it.week_id));
    }

    // Fully refunded (e.g. an accidental duplicate deposit you refunded): treat
    // the session as if it never happened so it can't inflate the amount paid or
    // mark a week as settled.
    if (grossAmounts.some((a) => a > 0) && amounts.every((a) => a === 0)) {
      for (const i of safeParseArray(md.paymentType === "balance" ? md.balance_items_json : md.items_json)) refundedKeys.add(regKey(i?.child_name || i?.student_name || md.childName, String(i?.week_id ?? "")));
      continue;
    }

    // A practice order is $0 in Stripe, and counts as what it would have cost.
    const practice = practiceAmounts(md);
    practice.forEach((cents, i) => { if (cents !== null) amounts[i] = cents; });

    if (md.paymentType === "balance") {
      // A prior balance payment settles those registrations; credit what was paid.
      safeParseArray(md.balance_items_json).forEach((b, i) => {
        const wk = b?.week_id;
        if (!wk) return;
        const name = (b.child_name || md.childName || "").trim();
        const key = regKey(name, wk);
        noteReg(key, name, wk, (s.created ?? NaN) * 1000);
        stripeKeys.add(key);
        settledKeys.add(key);
        addPaid(key, amounts[i] ?? (Number(b.balance_cents) || 0));
        restByKey.set(key, Number(b.balance_cents) || 0);
      });
    } else {
      // Initial checkout (deposit and/or full).
      const initialItems = safeParseArray(md.items_json);
      // A discount code reduces tuition (never the deposit), so the real owed
      // amount is fullPrice − discount. The discount is stored order-level and
      // applies to one full-payment line; only attribute it when the order is a
      // single line so we can pin it exactly. Otherwise we leave it unknown and
      // trust the settled flag (never over-charge a discounted family).
      const prices = safeParseArray(md.prices_json);
      const orderDiscountCents = parseInt(md.discountCents ?? "", 10) || 0;
      initialItems.forEach((it, i) => {
        const wk = it?.week_id;
        if (!wk) return;
        const name = (it.student_name || md.childName || "").trim();
        const key = regKey(name, wk);
        noteReg(key, name, wk, (s.created ?? NaN) * 1000);
        stripeKeys.add(key);
        if (prices[i] !== undefined && Number(prices[i]) >= 0) priceByKey.set(key, Math.round(Number(prices[i]) * 100));
        (typeof practice[i] === "number" ? practiceKeys : realKeys).add(key);
        const isDeposit = (it.payment_type ?? "full") === "deposit";
        const amt = amounts[i] ?? (isDeposit ? DEPOSIT_CENTS : getWeekFullPriceCents(wk));
        addPaid(key, amt);
        if (isDeposit) depositKeys.add(key);
        else settledKeys.add(key);
        if (appliedCode) {
          codeByKey.set(key, appliedCode);
          if (orderDiscountCents > 0 && initialItems.length === 1) {
            discountByKey.set(key, orderDiscountCents);
          }
        }
      });
    }
  }

  // 2) Tracker sheet (Zelle/check + master list) ---------------------------
  // Reconcile a sheet registration against the Stripe payments already loaded: if
  // the exact (child, week) isn't a known Stripe payment but a near-identically
  // spelled child paid for that same week on Stripe, it's the same kid with a
  // typo'd sheet spelling (e.g. "Adela" vs "Adlea", "O'Donnell" vs "ODonnell") —
  // attach to the Stripe registration instead of inventing a phantom one. We only
  // match sheet→Stripe, so two real siblings (each a distinct Stripe payment) are
  // never merged.
  const resolveSheetKey = (name: string, wk: string): string => {
    const exact = regKey(name, wk);
    if (stripeKeys.has(exact) || paidByKey.has(exact)) return exact;
    const target = normalizeChildName(name);
    for (const k of Array.from(stripeKeys)) {
      if (weekByKey.get(k) !== wk) continue;
      if (namesLikelySame(target, k.split("::")[0] ?? "")) return k;
    }
    return exact;
  };

  const { rows: sheetRows, loaded: sheetLoaded } = sheet;
  const paidInFullByCard = new Set(Array.from(settledKeys));
  const settledOnTab = new Set<string>(); // regKeys whose week tab says nothing more is owed
  // The sign-up tab has one status for all of a row's weeks, so each week's own tab knows better.
  const readTab = (row: SheetRow, tab: NonNullable<SheetRow["tab"]>) => {
    const key = resolveSheetKey(row.studentName, row.weekIds[0]);
    const cardOnly = /^stripe$/i.test(tab.method);
    if (cardOnly && refundedKeys.has(key)) return false; // written before the refund
    if (tab.status === "CANCELLED") settledOnTab.add(key);
    else if (tab.status === "FINANCIAL AID" || (classifyPayment(row.payment) === "full" && !paidInFullByCard.has(key))) {
      noteReg(key, row.studentName, row.weekIds[0], NaN);
      const discount = discountByKey.get(key) ?? 0;
      const price = (priceByKey.get(key) ?? getWeekFullPriceCents(row.weekIds[0])) - discount;
      const already = paidByKey.get(key) ?? 0;
      // Net is what came in, unless part of it was by card and has Stripe's fee taken off.
      const typed = !/stripe/i.test(tab.method) && !stripeKeys.has(key) ? tab.netCents : 0;
      paidByKey.set(key, typed || (tab.status === "FINANCIAL AID" ? already : Math.max(already, price)));
      settledKeys.add(key);
      settledOnTab.add(key);
    }
    return true;
  };
  // A promo code can change a deposit, so go by the amount on the week's tab. In
  // 2026 people typed those by hand, and every deposit was the same.
  const depositOnTab = new Map<string, number>();
  for (const { tab, ...row } of sheetRows) {
    if (!tab?.netCents || (row.season ?? 0) < 2027 || /stripe/i.test(tab.method) || classifyPayment(row.payment) !== "deposit" || !row.emails.includes(email)) continue;
    depositOnTab.set(resolveSheetKey(row.studentName, row.weekIds[0]), tab.netCents);
  }
  for (const row of sheetRows) {
    if (!row.emails.includes(email)) continue;
    if (row.tab && !readTab(row, row.tab)) continue;
    sawSheet = true;
    if (row.studentName && !studentName) studentName = row.studentName;
    const ts = Date.parse(row.timestamp);
    if (!Number.isNaN(ts)) noteSignup(ts);

    const status = classifyPayment(row.payment);
    // Only the balance was paid by card, so the deposit came by Zelle or check.
    if (status !== "none") {
      for (const wk of row.weekIds) {
        const key = resolveSheetKey(row.studentName, wk);
        if (!stripeKeys.has(key) || signedUpByCard.has(key)) continue;
        const before = (priceByKey.get(key) ?? getWeekFullPriceCents(wk)) - (restByKey.get(key) ?? 0);
        addPaid(key, restByKey.get(key) && before > 0 ? before : DEPOSIT_CENTS);
        signedUpByCard.add(key); // once, however many rows they have
      }
    }
    if (status === "full") {
      for (const wk of row.weekIds) {
        const key = resolveSheetKey(row.studentName, wk);
        noteReg(key, row.studentName, wk, ts);
        settledKeys.add(key);
        if (!paidByKey.has(key)) paidByKey.set(key, getWeekFullPriceCents(wk));
      }
    } else if (status === "deposit") {
      // Only credit a sheet deposit when Stripe doesn't already record this
      // registration (if the amount isn't on the week's tab → assume the $150 deposit).
      for (const wk of row.weekIds) {
        const key = resolveSheetKey(row.studentName, wk);
        if (!paidByKey.has(key) && !settledKeys.has(key)) {
          noteReg(key, row.studentName, wk, ts);
          paidByKey.set(key, depositOnTab.get(key) ?? DEPOSIT_CENTS);
          depositKeys.add(key);
        }
      }
    }
    // NOT PAID / blank / anything else → nothing owed on the balance page.
  }

  // 3) Build outstanding items — any week whose actual payments fall short of the
  // tuition owed still owes the difference. This is driven off amounts PAID, not
  // a settled flag: a refund (netted above) or an underpaid balance can leave a
  // "settled" week short (see the ashokn@ case), and that shortfall must resurface
  // so the family can pay it. Tuition owed = fullPrice − any discount applied.
  // If a discount code was used but we can't pin its amount, we trust the settled
  // flag instead of guessing, so a discounted family is never over-charged.
  const allKeys = new Set<string>([
    ...Array.from(settledKeys),
    ...Array.from(depositKeys),
    ...Array.from(paidByKey.keys()),
  ]);
  const nameOf = (key: string) => properName(nameByKey.get(key) ?? studentName ?? "");
  const weekOf = (key: string) => weekByKey.get(key) ?? key.split("::").pop() ?? "";

  const outstandingKeys = new Set<string>();
  const items: BalanceItem[] = [];
  for (const key of Array.from(allKeys)) {
    const code = codeByKey.get(key);
    const discountCents = discountByKey.get(key) ?? 0;
    if (settledOnTab.has(key)) continue;
    // Discounted but amount unknown → trust settled, don't invent a balance.
    if (code && discountCents === 0 && settledKeys.has(key)) continue;
    const weekId = weekOf(key);
    const fullPriceCents = priceByKey.get(key) ?? getWeekFullPriceCents(weekId);
    const owedCents = fullPriceCents - discountCents;
    const paidCents = Math.min(paidByKey.get(key) ?? 0, owedCents);
    const balanceDueCents = owedCents - paidCents;
    if (balanceDueCents <= 0) continue;
    outstandingKeys.add(key);
    items.push({
      id: key,
      studentName: nameOf(key),
      weekId,
      weekLabel: getCampWeekLabel(weekId),
      locationName: getCampLocationName(weekId),
      fullPriceCents,
      depositPaidCents: paidCents,
      balanceDueCents,
      ...(code ? { discountCode: code } : {}),
      ...(!realKeys.has(key) && (practiceKeys.has(key) || findWeek(weekId)?.pretend) ? { practice: true as const } : {}),
    });
  }
  items.sort((a, b) => a.weekId.localeCompare(b.weekId) || a.studentName.localeCompare(b.studentName));

  // 4) Build purchase history — every registration paid toward, real amount -----
  const history: HistoryItem[] = [];
  for (const key of Array.from(allKeys)) {
    const weekId = weekOf(key);
    const fullPriceCents = priceByKey.get(key) ?? getWeekFullPriceCents(weekId);
    const code = codeByKey.get(key);
    history.push({
      id: key,
      studentName: nameOf(key),
      weekId,
      weekLabel: getCampWeekLabel(weekId),
      locationName: getCampLocationName(weekId),
      fullPriceCents,
      amountPaidCents: paidByKey.get(key) ?? 0,
      signedUpAt: signedByKey.has(key) ? new Date(signedByKey.get(key)!).toISOString() : null,
      // A registration still carrying an outstanding balance isn't paid in full,
      // even if a (short) balance payment marked it settled.
      status:
        settledKeys.has(key) && !outstandingKeys.has(key)
          ? "paid_in_full"
          : "deposit_paid",
      ...(code ? { discountCode: code } : {}),
    });
  }
  history.sort((a, b) => a.weekId.localeCompare(b.weekId) || a.studentName.localeCompare(b.studentName));

  const totalDueCents = items.reduce((sum, i) => sum + i.balanceDueCents, 0);
  const totalPaidCents = history.reduce((sum, h) => sum + h.amountPaidCents, 0);
  const source: BalanceResult["source"] =
    sawStripe && sawSheet ? "mixed" : sawStripe ? "stripe" : sawSheet ? "sheet" : "none";

  return {
    parentEmail: email,
    studentName: properName(studentName),
    signedUpAt: signedUp !== null ? new Date(signedUp).toISOString() : null,
    source,
    items,
    totalDueCents,
    hasBalance: items.length > 0,
    history,
    totalPaidCents,
    sheetLoaded,
  };
}

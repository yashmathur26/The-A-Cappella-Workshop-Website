import { createHash } from "crypto";
import type Stripe from "stripe";
import type { AdminExpenses } from "@shared/admin";
import { healthOf } from "@shared/parent-forms";
import { campToday, campYear, settings, weekLabel, type CampWeekSetting } from "@shared/site-settings";
import { forgetEveryone, forSummer, groupStudents, loadFormAnswers, onlySummer, type Everyone, type FormAnswers } from "./admin-data";
import { computeEveryone, getWeekFullPriceCents, normalizeChildName, parseTracker, safeParseArray, sessionEmail, sheetUrls } from "./balance";
import { groupFamilies } from "./families";
import {
  addPaymentColumn, addRevenueLine, dateTab, dueDate, fillExpenses, findWeekTab, isOnSheet, newExpensesTab, newSummaryTab, newWeekTab, numberedTabs, planChanges, readWeekTab, samePerson, summaryRows, tabTitle, writeSummary,
  type Card, type Hold, type Level, type PlannedWeek, type Signup, type ZelleIn,
} from "./expenses-plan";
import { campForms } from "./google-forms";
import { changeSheet, listTabs, readTabs, SheetAccessError, sheetsAccount, spreadsheetId, type SheetRequest } from "./google-sheets";
import { IGNORED_SESSIONS } from "./ignored-sessions";
import { recordProblem } from "./site-problems";
import { practiceAmounts } from "./test-checkout";
import { allFormLinks, freshSettings } from "./site-settings";
import { updateWeekCounts } from "./week-counts";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

/**
 * Keeps each summer's expenses workbook (its tracker sheet) up to date with
 * sign-ups, card payments and finished forms. Runs a few seconds after any of
 * those happen, and every hour in case one was missed.
 */

/** From this summer on, the website makes the week tabs and keeps them. Before it, people did. */
const FIRST_AUTOMATIC_YEAR = 2027;

/** What Stripe has for each "<email>|<child>|<week>", after its fees and any refunds. */
export async function loadCards(stripe: Stripe): Promise<Map<string, Card>> {
  const cards = new Map<string, Card>();
  const list = stripe.checkout.sessions.list({ limit: 100, expand: ["data.line_items", "data.payment_intent.latest_charge.balance_transaction"] });
  for await (const s of list) {
    const free = s.payment_status === "no_payment_required" && s.status === "complete";
    if (IGNORED_SESSIONS.has(s.id) || (s.payment_status !== "paid" && !free)) continue;
    const md = s.metadata ?? {};
    const isBalance = md.paymentType === "balance";
    const items = safeParseArray(isBalance ? md.balance_items_json : md.items_json).filter((i) => i?.week_id);
    if (!items.length) continue;
    const lines = (s.line_items?.data ?? []).filter((l) => !/processing fee/i.test(l.description ?? "")).map((l) => l.amount_total ?? 0);
    const amounts = items.map((i, n) => lines[n] ?? (isBalance ? Number(i.balance_cents) || 0 : i.payment_type === "deposit" ? 15_000 : getWeekFullPriceCents(i.week_id)));
    const tuition = amounts.reduce((a, b) => a + b, 0);
    const charge = (s.payment_intent as Stripe.PaymentIntent | null)?.latest_charge as Stripe.Charge | null | undefined;
    const fee = charge?.balance_transaction as Stripe.BalanceTransaction | null | undefined;
    const back = charge?.amount_refunded ?? 0;
    const refunded = tuition > 0 && back >= tuition;
    const net = free || !s.amount_total ? 0 : fee ? fee.net - back : null;
    const shares = net === null ? null : splitCents(net, tuition ? amounts : items.map(() => 1));
    const given = splitCents(back, tuition ? amounts : items.map(() => 1));
    // Practice weeks charge nothing, so they show what would have come in.
    const practice = items.map((_, n) => practiceAmounts(md)[n] ?? 0);
    const wouldBe = splitCents(afterCardFees(practice.reduce((a, b) => a + b, 0)), practice);
    items.forEach((item, n) => {
      const key = `${sessionEmail(s)}|${normalizeChildName(item.child_name || item.student_name || md.childName)}|${item.week_id}`;
      const level: Level = refunded ? "none" : !isBalance && item.payment_type === "deposit" ? "deposit" : "full";
      const mine = shares && (shares[n] + wouldBe[n]) / 100;
      const code = String(md.appliedCode || md.promoCode || md.referralName || "").trim();
      cards.set(key, addCards(cards.get(key), { level, net: mine, refunded, codes: code ? [code] : [], back: given[n] / 100 }));
    });
  }
  return cards;
}

/** What's left of a card payment: our 3.6% is added, then Stripe takes 2.9% and 30 cents. */
export function afterCardFees(cents: number): number {
  if (!cents) return 0;
  const charged = cents + Math.round(cents * 0.036);
  return charged - Math.round(charged * 0.029 + 30);
}

/** Shares whole cents out by weight, so the parts add up to exactly what came in. */
export function splitCents(total: number, weights: number[]): number[] {
  const all = weights.reduce((a, b) => a + b, 0) || 1;
  let sofar = 0, given = 0;
  return weights.map((w) => {
    sofar += w;
    const upTo = Math.round((total * sofar) / all);
    const mine = upTo - given;
    given = upTo;
    return mine;
  });
}

function addCards(a: Card | undefined, b: Card): Card {
  if (!a) return b;
  const order: Level[] = ["none", "deposit", "full"];
  return { level: order[Math.max(order.indexOf(a.level), order.indexOf(b.level))], net: a.net === null || b.net === null ? null : a.net + b.net, refunded: a.refunded && b.refunded, codes: Array.from(new Set([...a.codes, ...b.codes])), back: a.back + b.back };
}

/** One entry per student for one summer, from Stripe, the sign-up tab and the forms saved here. */
export function buildSignups(all: Everyone, cards: Map<string, Card>, answers: FormAnswers, year: number, weekIds: Set<string>, /** Paid for, so they go on even if no form names them. */ arrived: StudentWeek[] = []): Signup[] {
  const everyone = forSummer(all, year);
  const families = groupFamilies(everyone.people);
  const forms = campForms(year).map((f) => f.name);
  type Draft = Signup & { names: string[] };
  const list: Draft[] = [];
  const draftFor = (name: string, emails: string[]): Draft => {
    // Two children can have the same name, so it has to be the same family too.
    const family = (x: Draft) => (x.emails.length && emails.length ? families.same(x.emails[0], emails[0]) : false);
    let s = list.find((x) => family(x) && normalizeChildName(x.name) === normalizeChildName(name)) ?? list.find((x) => family(x) && samePerson(x, { name, emails }))
      ?? (emails.length ? undefined : list.find((x) => normalizeChildName(x.name) === normalizeChildName(name)));
    if (!s) list.push((s = { name, names: [], emails: [], parentName: "", parentEmail: "", studentEmail: "", code: "", notes: "", health: null, questionnaire: null, weeks: [], rows: [] }));
    if (!s.names.includes(name)) s.names.push(name);
    for (const e of emails) if (!s.emails.includes(e)) s.emails.push(e);
    return s;
  };
  const order: Level[] = ["none", "deposit", "full"];

  for (const st of onlySummer(groupStudents(everyone), year)) {
    const s = draftFor(st.name, st.emails);
    for (const w of st.weeks) {
      if (!weekIds.has(w.weekId)) continue;
      const paid: Level = w.status === "paid" || w.sheetSaysPaid ? "full" : w.status === "deposit" ? "deposit" : "none";
      const had = s.weeks.find((x) => x.weekId === w.weekId);
      if (!had) s.weeks.push({ weekId: w.weekId, paid, dueCents: w.dueCents, priceCents: getWeekFullPriceCents(w.weekId), card: null, cancelled: false });
      else if (order.indexOf(paid) > order.indexOf(had.paid)) Object.assign(had, { paid, dueCents: w.dueCents });
    }
  }
  for (const row of everyone.sheet.rows) {
    if (!row.weekIds.some((id) => weekIds.has(id)) || (!row.studentName && !row.emails.length)) continue;
    const s = draftFor(row.studentName || "Name not given", row.emails);
    s.rows.push(row);
    s.parentName ||= row.parentName; s.parentEmail ||= row.parentEmail || row.emails[0] || "";
    s.studentEmail ||= row.studentEmail; s.code ||= row.code; s.notes ||= row.notes;
  }

  for (const a of arrived) {
    if (!weekIds.has(a.weekId)) continue;
    const s = list.find((x) => samePerson(x, a)) ?? draftFor(a.name, a.emails);
    s.parentName ||= a.parent ?? ""; s.parentEmail ||= a.emails[0] ?? "";
    if (!s.weeks.some((w) => w.weekId === a.weekId)) s.weeks.push({ weekId: a.weekId, paid: "none", dueCents: 0, priceCents: getWeekFullPriceCents(a.weekId), card: null, cancelled: false });
  }

  return list.filter((s) => s.weeks.length).map(({ names, ...s }) => {
    const keys = names.map(normalizeChildName);
    const payer = everyone.people.find((p) => keys.includes(normalizeChildName(p.child)) && p.emails.some((e) => s.emails.includes(e)) && p.parents.length);
    const saved = s.emails.flatMap((e) => keys.map((k) => answers.get(`${e}|${k}`))).filter((a) => a !== undefined);
    const rows = saved.flatMap((a) => a.forms).filter((f) => f.season === year);
    return {
      ...s,
      parentName: s.parentName || payer?.parents[0] || saved.map((a) => a.parent?.full_name).find(Boolean) || "",
      parentEmail: s.parentEmail || s.emails[0] || "",
      health: forms.includes("health") ? rows.some((f) => healthOf(f) !== null) : null,
      questionnaire: forms.includes("questionnaire") ? rows.some((f) => Boolean(f.questionnaire)) : null,
      weeks: s.weeks.map((w) => {
        const asked = s.rows.filter((r) => r.weekIds.includes(w.weekId));
        const card = s.emails.flatMap((e) => Array.from(new Set(keys)).map((k) => cards.get(`${e}|${k}|${w.weekId}`))).filter((c) => c !== undefined).reduce<Card | undefined>(addCards, undefined);
        return {
          ...w, cancelled: asked.length > 0 && asked.every((r) => r.payment.includes("CANCEL")),
          card: card ? { ...card, net: card.net === null ? null : Math.round(card.net * 100) / 100 } : null,
        };
      }),
    };
  });
}

// --- Google calls, replaceable so the whole thing can be tried on a pretend sheet ---
export const sheetsApi = { listTabs, readTabs, changeSheet };
/** The totals are only written again when something in it changed. */
const lastSummary = new Map<string, string>();

const link = (year: number) => allFormLinks()[year]?.tracker ?? "";
const gidOf = (url: string) => Number(sheetUrls(url).csv.match(/gid=(\d+)/)![1]);

/** Before anything is read: a new form's sheet needs its PAYMENT column, or the balance page can't use it. */
async function preparePayments(year: number) {
  const id = spreadsheetId(link(year))!;
  const info = (await sheetsApi.listTabs(id)).find((t) => t.id === gidOf(link(year)));
  if (!info) throw new Error("the tab in the tracker sheet's link isn't there any more");
  const [tab] = await sheetsApi.readTabs(id, [info], true);
  await sheetsApi.changeSheet(id, addPaymentColumn(tab));
}

export async function syncYear(year: number, everyone: Everyone, cards: Map<string, Card>, answers: FormAnswers, dryRun = false, hold?: Hold, zelle?: ZelleIn[], arrived: StudentWeek[] = []) {
  const id = spreadsheetId(link(year))!;
  const ours = year >= FIRST_AUTOMATIC_YEAR;
  const weeks = settings.camps.weeks.filter((w) => isOnSheet(w) && Number(w.start.slice(0, 4)) === year).sort((a, b) => a.start.localeCompare(b.start));
  const all = await sheetsApi.listTabs(id);
  const trackerInfo = all.find((t) => t.id === gidOf(link(year)));
  if (!trackerInfo) throw new Error("the tab in the tracker sheet's link isn't there any more");

  const requests: SheetRequest[] = [];
  const used = new Set(all.map((t) => t.id));
  const newId = (wanted: number) => { while (used.has(wanted)) wanted++; used.add(wanted); return wanted; };
  const matched = weeks.map((week) => ({ week, info: findWeekTab(all, week) }));
  const spare = ours ? numberedTabs(all).filter((t) => !matched.some((m) => m.info?.id === t.id)) : [];
  const found = matched.map((f) => ({ ...f, info: f.info ?? spare.shift() }));
  // Two summers can share one workbook; then each has its own Expenses and Summary.
  const shared = Object.keys(allFormLinks()).some((y) => Number(y) !== year && spreadsheetId(link(Number(y))) === id);
  const named = (name: string) => (shared ? `${name} ${year}` : name);
  const expensesInfo = all.find((t) => t.title === named("Expenses"));
  let expenses = expensesInfo && ours ? (await sheetsApi.readTabs(id, [expensesInfo]))[0] : null;
  const tabs = await sheetsApi.readTabs(id, found.flatMap((f) => f.info ?? []));
  const [tracker] = await sheetsApi.readTabs(id, [trackerInfo], true);
  const planned: PlannedWeek[] = [];
  const unreadable: string[] = [];
  for (const { week, info } of found) {
    let tab = tabs.find((t) => t.id === info?.id);
    if (!tab) {
      if (!ours) continue;
      const made = newWeekTab(week, newId(Number(week.start.replace(/-/g, ""))));
      requests.push(...made.requests);
      tab = made.tab;
      if (expenses) {
        const added = addRevenueLine(expenses, { title: tab.title, view: readWeekTab(tab)! });
        requests.push(...added.requests);
        expenses = added.tab;
      }
    } else if (ours) {
      // Its dates were just set, or changed.
      const rename = tab.title !== tabTitle(week) && !all.some((t) => t.title === tabTitle(week));
      requests.push(...dateTab(tab, week, rename));
      if (rename) tab = { ...tab, title: tabTitle(week) };
    }
    const view = readWeekTab(tab);
    const due = view && dueDate(view, week);
    if (view) planned.push({ week, view, add: ours && week.end >= campToday(), late: Boolean(due && due < campToday()) });
    else unreadable.push(tab.title);
  }

  const signups = buildSignups(everyone, cards, answers, year, new Set(weeks.map((w) => w.id)), arrived);
  const plan = planChanges(signups, planned, tracker, ours, hold, zelle);
  requests.push(...plan.requests);
  const lost = ours && weeks.length ? (parseTracker(tracker.rows, [year]) ?? []).filter((r) => !r.weekIds.length && !r.payment.includes("CANCEL") && r.studentName) : [];
  const notes = [...plan.notes, ...lost.map((r) => `${r.studentName} is on the sign-up tab, but their dates don't match any week on the website. Check that the form's dates and the website's weeks are the same.`), ...unreadable.map((t) => `The "${t}" tab needs its row of headings, with "Student Name" and "Payment Status".`)];

  let remember = () => {};
  if (ours && planned.length) {
    if (!expensesInfo) requests.push(...newExpensesTab(newId(year * 10_000 + 1), named("Expenses"), year));
    const shown = planned.map((p) => ({ label: labelOf(p.week), title: p.view.tab.title, view: p.view }));
    const totals = expenses && fillExpenses(expenses, shown, plan.owedCents);
    const summary = totals ? null : all.find((t) => t.title === named("Summary"));
    const summaryId = summary?.id ?? newId(year * 10_000 + 2);
    if (!totals && !summary) requests.push(...newSummaryTab(summaryId, named("Summary")));
    const write = totals ?? writeSummary(summaryId, summaryRows(year, shown, named("Expenses"), plan.owedCents));
    const print = createHash("sha256").update(JSON.stringify(write)).digest("hex");
    if ((!totals && !summary) || lastSummary.get(`${id}|${year}`) !== print) requests.push(...write);
    remember = () => { lastSummary.set(`${id}|${year}`, print); };
  }
  if (!dryRun) {
    await sheetsApi.changeSheet(id, requests);
    remember();
  }
  return { changes: plan.changes, notes, requests };
}
const labelOf = (w: CampWeekSetting) => weekLabel(w).replace(/,.*$/, "");

// --- Running it ----------------------------------------------------------

let stripe: Stripe | null = null;

export type StudentWeek = { weekId: string; name: string; emails: string[]; parent?: string };
/** Nobody goes on a week's tab until they've paid. `arrived`: whose Zelle money just came in, so they need a row for it. */
export const onlyPaid = (arrived: StudentWeek[]): Hold => (s, weekId) =>
  !arrived.some((x) => x.weekId === weekId && x.emails.some((e) => s.emails.includes(e)) && samePerson(x, s));
const status = new Map<number, { at: string | null; problem: string | null; notes: string[] }>();
let timer: NodeJS.Timeout | null = null;
let running: Promise<void> | null = null;

async function run(arrived: StudentWeek[]) {
  if (!stripe) return;
  await freshSettings();
  const years = Object.keys(allFormLinks()).map(Number).filter((y) => link(y)).sort();
  const failed = (year: number, err: unknown) => {
    const detail = err instanceof Error ? err.message : String(err);
    const problem = err instanceof SheetAccessError
      ? `The website can't change this sheet yet. Open it, press Share, and add ${sheetsAccount()} as an Editor.`
      : "The last update didn't work. The website tries again every hour.";
    status.set(year, { at: status.get(year)?.at ?? null, notes: [], problem });
    console.error(`[expenses] ${year} not updated: ${detail}`);
    if (!(err instanceof SheetAccessError) || year === campYear()) void recordProblem({ kind: "server", message: `The Summer ${year} expenses sheet wasn't updated.`, detail: `${problem} ${detail}`, page: "Expenses sheet" });
  };
  const ready: number[] = [];
  for (const year of years) {
    try {
      if (year >= FIRST_AUTOMATIC_YEAR) await preparePayments(year);
      ready.push(year);
    } catch (err) { failed(year, err); }
  }
  if (!ready.length) return;
  try {
    // Without what's typed on the week tabs: planChanges reads those itself.
    const { zelleIn } = await import("./zelle"); // here, because that file uses this one
    const [data, cards, answers, zelle] = await Promise.all([computeEveryone(stripe, false), loadCards(stripe), loadFormAnswers(dbAsServer()), zelleIn()]);
    // Without every sign-up, someone could look unpaid or missing.
    if (!data.sheet.loaded) throw new Error("a tracker sheet couldn't be read");
    for (const year of ready) {
      try {
        const { changes, notes } = await syncYear(year, data, cards, answers, false, onlyPaid(arrived), zelle, arrived);
        status.set(year, { at: new Date().toISOString(), problem: null, notes });
        if (changes.length) console.log(`[expenses] ${year}: ${changes.length} changes`); // no names in the log
      } catch (err) { failed(year, err); }
    }
    await updateWeekCounts(stripe, true); // payments typed on the sheet take spots too
    forgetEveryone(); // the admin page shows the change straight away
  } catch (err) { ready.forEach((year) => failed(year, err)); }
}

/** One at a time: two at once could both add the same student. `arrived`: whose money just came in, see onlyPaid. */
export async function updateExpenses(arrived: StudentWeek[] = []): Promise<void> {
  while (running) await running;
  running = run(arrived).catch((err) => console.error("[expenses]", err instanceof Error ? err.message : err)).finally(() => { running = null; });
  await running;
}

/** Anything else that writes to a sheet waits its turn here, so rows can't move while it's working. */
export async function withSheets<T>(work: () => Promise<T>): Promise<T> {
  while (running) await running;
  const job = work();
  running = job.then(() => {}, () => {}).finally(() => { running = null; });
  return job;
}

/** Something just changed. Waits a little, so a sign-up and its payment go in together and Google and Stripe have caught up. */
export function expensesSoon(): void {
  if (!stripe) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void updateExpenses(); }, 20_000);
  timer.unref();
}

/** On the live site only, so test sign-ups never reach the real books. */
export function startExpenses(live: Stripe | null) {
  if (process.env.NODE_ENV === "production" && sheetsAccount() && hasSupabaseKeys()) stripe = live;
}

/** For the admin page. */
export function expensesStatus(year: number): AdminExpenses {
  const s = status.get(year);
  return { on: stripe !== null, account: sheetsAccount(), hasSheet: Boolean(link(year)), at: s?.at ?? null, problem: s?.problem ?? null, notes: s?.notes ?? [] };
}

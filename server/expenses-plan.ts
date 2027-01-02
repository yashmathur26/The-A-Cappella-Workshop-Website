import type { CampWeekSetting } from "@shared/site-settings";
import { isShown, LOCATIONS, weekLabel } from "@shared/site-settings";
import { classifyPayment, namesLikelySame, normalizeChildName, trackerColumns, type SheetRow } from "./balance";
import { sameParent } from "./families";
import type { Cell, SheetRequest, Tab } from "./google-sheets";

/**
 * Works out what to change in a summer's expenses workbook: one tab per camp
 * week, an Expenses tab for costs, and a Summary tab. Nothing here talks to
 * Google, so it can be checked against a copy of a sheet.
 *
 * What people type wins. The website only moves a payment forward (not paid,
 * deposit, full), and never touches FINANCIAL AID, 1/2 OFF or CANCELLED.
 */
export type Level = "none" | "deposit" | "full";
const RANK: Record<Level, number> = { none: 0, deposit: 1, full: 2 };
const higher = (a: Level, b: Level) => (RANK[a] >= RANK[b] ? a : b);

/** What Stripe has for one student's week. `net` is dollars after Stripe's fee, or null until Stripe has worked it out. */
export type Card = { level: Level; net: number | null; refunded: boolean; /** Promo codes used at checkout. */ codes: string[]; /** Dollars given back. */ back: number };
export type SignupWeek = { weekId: string; paid: Level; card: Card | null; cancelled: boolean; dueCents: number; priceCents: number };
export type Signup = {
  name: string; emails: string[]; parentName: string; parentEmail: string; studentEmail: string; code: string; notes: string;
  /** Null when that form isn't asked for this summer. */
  health: boolean | null; questionnaire: boolean | null;
  weeks: SignupWeek[];
  /** Their rows on the sign-up tab. */
  rows: SheetRow[];
};

type Person = { name: string; emails: string[] };
const NO_NAME = "name not given";

/** The same student, written differently? Small differences only count when a parent's email matches too. */
export function samePerson(a: Person, b: Person): boolean {
  const x = normalizeChildName(a.name), y = normalizeChildName(b.name);
  const sharesEmail = a.emails.some((e) => b.emails.includes(e));
  if (x === y) return sharesEmail || (x.includes(" ") && x !== NO_NAME);
  if (!sharesEmail || !x || !y) return false;
  if (namesLikelySame(x, y)) return true;
  // "Sam" and "Sam T. Example"
  const [short, long] = [x.split(" "), y.split(" ")].sort((p, q) => p.length - q.length);
  return short[0] === long[0] && short.every((part) => long.includes(part));
}

// --- Reading a week's tab ------------------------------------------------

const STATUSES = ["NOT PAID", "DEPOSIT PAID", "FULL PAID", "INVOICE SENT", "OVERDUE", "FINANCIAL AID", "1/2 OFF", "CANCELLED"];
const METHODS = ["Stripe", "Zelle", "Check", "PayPal", "Stripe, Zelle", "Stripe, Check", "Stripe, PayPal"];
const FORM_STATES = ["Completed", "Sent", "Not Completed"];
const HEADINGS = ["", "Parent Name", "Parent Email", "Student Name", "Student Email", "Payment Status", "Payment Method", "CODE", "Net", "Health Form", "Student Questionnaire", "Other Info"];

const letter = (col: number) => String.fromCharCode(65 + col);
const text = (v: Cell | undefined) => String(v ?? "").trim();

export type WeekRow = Person & { at: number; parent: string; status: string; method: string; net: string; health: string; questionnaire: string };
export type WeekTab = { tab: Tab; col: Record<"number" | "parent" | "email" | "student" | "studentEmail" | "status" | "method" | "code" | "net" | "health" | "questionnaire" | "notes", number>; head: number; total: number; people: WeekRow[] };

/**
 * How much of a week a row says is paid. OVERDUE and INVOICE SENT replace
 * DEPOSIT PAID, so there a payment method or amount means the deposit came in.
 */
export function levelOf(row: Pick<WeekRow, "status" | "method" | "net">): Level {
  if (/^(OVERDUE|INVOICE SENT)$/.test(row.status)) return row.method || Number(row.net.replace(/[$,\s]/g, "")) > 0 ? "deposit" : "none";
  return classifyPayment(row.status);
}

/** The last day to pay: what's typed at the top of the tab, or three weeks before camp. Null while the dates aren't decided. */
export function dueDate(view: WeekTab, week: CampWeekSetting): string | null {
  const typed = view.tab.rows.slice(0, view.head).flat().map(text).map((c) => c.match(/payments due:.*?([a-z]{3,9})\.? (\d{1,2})/i)).find(Boolean);
  const at = typed ? Date.parse(`${typed[1]} ${typed[2]}, ${week.start.slice(0, 4)} 12:00 UTC`) : week.name ? NaN : Date.parse(`${week.start}T12:00:00Z`) - 21 * 86_400_000;
  return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 10);
}

/** Columns are found by heading: they aren't in the same order on every tab. */
export function readWeekTab(tab: Tab): WeekTab | null {
  const head = tab.rows.slice(0, 6).findIndex((r) => { const h = r.map((c) => text(c).toLowerCase()); return h.includes("student name") && h.includes("payment status"); });
  if (head < 0) return null;
  const heads = tab.rows[head].map((c) => text(c).toLowerCase());
  const find = (name: string) => heads.indexOf(name);
  const col = {
    number: heads[0] === "" ? 0 : -1, parent: find("parent name"), email: find("parent email"), student: find("student name"), studentEmail: find("student email"),
    status: find("payment status"), method: find("payment method"), code: find("code"), net: find("net"), health: find("health form"), questionnaire: find("student questionnaire"), notes: find("other info"),
  };
  const people: WeekRow[] = [];
  let total = -1;
  tab.rows.forEach((r, at) => {
    if (at <= head || total >= 0) return;
    const get = (c: number) => (c >= 0 ? text(r[c]) : "");
    if (!get(col.student) && r.some((c) => /^total/i.test(text(c)))) { total = at; return; }
    if (!get(col.student) && !get(col.email)) return;
    people.push({
      at, name: get(col.student), parent: get(col.parent), emails: get(col.email).toLowerCase().split(/[\s,;]+/).filter((e) => e.includes("@")),
      status: get(col.status).toUpperCase(), method: get(col.method), net: get(col.net), health: get(col.health), questionnaire: get(col.questionnaire),
    });
  });
  return { tab, col, head, total, people };
}

/** Stripe takes a moment to work out its fee, and Net stays blank until then. */
export const cardNotIn = (name: string, title: string) => `Net for ${name} on the ${title} tab is still blank for their card payment. The website fills that in first, then adds this. Or type the card amount in yourself.`;

/**
 * A Zelle payment for one row: added to what's there, like a person would type it.
 * Returns why not, in plain words, when the row can't take it. `code` is the promo
 * code they used, and `email` the account they paid from, so it shows up there.
 */
export function addZelle({ tab, col }: WeekTab, row: WeekRow, { cents, full, code = "", email = "" }: { cents: number; full: boolean; code?: string; email?: string }): SheetRequest[] | string {
  if (row.status === "CANCELLED") return `${row.name} is marked CANCELLED on the ${tab.title} tab. Change that first if they're coming after all.`;
  const before = Number(row.net.replace(/[$,\s]/g, "") || 0);
  if (!Number.isFinite(before)) return `Net for ${row.name} on the ${tab.title} tab isn't a number. Fix that first.`;
  if (col.method < 0 || col.net < 0) return `The ${tab.title} tab needs a "Payment Method" and a "Net" column.`;
  // Adding to a blank would leave the card payment out of the total for good.
  if (!row.net && /stripe/i.test(row.method)) return cardNotIn(row.name, tab.title);
  // OVERDUE and INVOICE SENT stay after a deposit: with a method filled in, they already mean "deposit paid".
  const status = full ? (row.status === "FINANCIAL AID" ? row.status : "FULL PAID") : ["", "NOT PAID"].includes(row.status) ? "DEPOSIT PAID" : row.status;
  const typedCode = col.code >= 0 ? text(tab.rows[row.at][col.code]) : "";
  const method = /zelle/i.test(row.method) ? row.method : [row.method, "Zelle"].filter(Boolean).join(", ");
  return [
    ...(status !== row.status ? [put(tab.id, row.at, col.status, value(status))] : []),
    ...(method !== row.method ? [put(tab.id, row.at, col.method, value(method))] : []),
    put(tab.id, row.at, col.net, value(Math.round(before * 100 + cents) / 100)),
    ...(code && col.code >= 0 && !typedCode.toLowerCase().includes(code.toLowerCase()) ? [put(tab.id, row.at, col.code, value([typedCode, code].filter(Boolean).join(", ")))] : []),
    ...(email && col.email >= 0 && !row.emails.includes(email) ? [put(tab.id, row.at, col.email, value([...row.emails, email].join(", ")))] : []),
  ];
}

// --- Names of tabs -------------------------------------------------------

const plain = (s: string) => s.toLowerCase().replace(/[–—]/g, "-").replace(/\s*-\s*/g, "-").replace(/\s+/g, " ").trim();
export function tabTitle(week: Pick<CampWeekSetting, "location" | "start" | "end" | "name">, dates: { start: string; end: string; name?: string } = week): string {
  const label = weekLabel(dates).replace(/,.*$/, "").replace(/–/g, "-");
  return week.location === "lexington" ? label : `${LOCATIONS.find((l) => l.id === week.location)!.name} ${label}`;
}
export function findWeekTab<T extends { title: string }>(tabs: T[], week: CampWeekSetting): T | undefined {
  const names = week.oldName ? [{ start: week.start, end: week.end, name: week.oldName }] : [];
  for (const dates of [week, ...(week.oldDates ?? []), ...names]) {
    const found = tabs.find((t) => plain(t.title) === plain(tabTitle(week, dates)));
    if (found) return found;
  }
}

/** Tabs named "Week 1", "Week 2"… wait for their dates: the earliest week without a tab takes the lowest number. */
export function numberedTabs<T extends { title: string }>(tabs: T[]): T[] {
  const number = (t: T) => Number(t.title.match(/^\s*week\s+(\d+)\s*$/i)?.[1] ?? NaN);
  return tabs.filter((t) => !Number.isNaN(number(t))).sort((a, b) => number(a) - number(b));
}

/** "Payments Due: Monday, July 5", three weeks before camp starts. */
export function dueHeading(week: Pick<CampWeekSetting, "start" | "name">): string {
  if (week.name) return "Payments Due: ";
  const due = new Date(`${week.start}T12:00:00Z`);
  due.setUTCDate(due.getUTCDate() - 21);
  return `Payments Due: ${due.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" })}`;
}

// --- Building requests ---------------------------------------------------

/** An empty cell is left truly empty: Google counts a blank piece of text as something. */
const value = (v: Cell) => (v === "" ? {} : { userEnteredValue: typeof v === "number" ? { numberValue: v } : typeof v === "boolean" ? { boolValue: v } : { stringValue: v } });
const formula = (f: string) => ({ userEnteredValue: { formulaValue: f } });
const put = (sheetId: number, rowIndex: number, columnIndex: number, cell: object): SheetRequest =>
  ({ updateCells: { start: { sheetId, rowIndex, columnIndex }, rows: [{ values: [cell] }], fields: "userEnteredValue" } });
const dropdown = (sheetId: number, startRowIndex: number, endRowIndex: number, column: number, options: string[]): SheetRequest => ({
  setDataValidation: {
    range: { sheetId, startRowIndex, endRowIndex, startColumnIndex: column, endColumnIndex: column + 1 },
    rule: { condition: { type: "ONE_OF_LIST", values: options.map((userEnteredValue) => ({ userEnteredValue })) }, showCustomUi: true, strict: false },
  },
});
const color = (hex: string) => ({ red: parseInt(hex.slice(0, 2), 16) / 255, green: parseInt(hex.slice(2, 4), 16) / 255, blue: parseInt(hex.slice(4, 6), 16) / 255 });
const bold = (sheetId: number, startRowIndex: number, endRowIndex: number, startColumnIndex = 0, endColumnIndex = 12): SheetRequest => ({
  repeatCell: { range: { sheetId, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" },
});
const dollars = (sheetId: number, startColumnIndex: number, startRowIndex: number, endRowIndex: number): SheetRequest => ({
  repeatCell: { range: { sheetId, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex: startColumnIndex + 1 }, cell: { userEnteredFormat: { numberFormat: { type: "CURRENCY", pattern: "$#,##0.00" } } }, fields: "userEnteredFormat.numberFormat" },
});
const widths = (sheetId: number, pixels: number[]): SheetRequest[] => pixels.map((pixelSize, i) =>
  ({ updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 }, properties: { pixelSize }, fields: "pixelSize" } }));
const addTab = (sheetId: number, title: string, rowCount: number, columnCount: number, frozenRowCount = 0): SheetRequest =>
  ({ addSheet: { properties: { sheetId, title, gridProperties: { rowCount, columnCount, frozenRowCount } } } });
const fill = (sheetId: number, rows: object[][]): SheetRequest => ({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: rows.map((values) => ({ values })), fields: "userEnteredValue" } });

const BLANK_ROWS = 5;

/** A week's tab, laid out like the 2026 ones. */
export function newWeekTab(week: CampWeekSetting, id: number): { requests: SheetRequest[]; tab: Tab } {
  const title = tabTitle(week);
  const total = 2 + BLANK_ROWS;
  const rows: Cell[][] = [[dueHeading(week)], HEADINGS, ...Array.from({ length: BLANK_ROWS }, () => []), ["", "", "", "", "", "TOTAL REVENUE:"]];
  const range = { sheetId: id, startRowIndex: 2, endRowIndex: 300, startColumnIndex: 0, endColumnIndex: 11 };
  const rule = (index: number, status: string, hex: string): SheetRequest => ({
    addConditionalFormatRule: { index, rule: { ranges: [range], booleanRule: { condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: `=$F3="${status}"` }] }, format: { backgroundColor: color(hex) } } } },
  });
  return {
    tab: { id, title, rows },
    requests: [
      addTab(id, title, 300, 12, 2),
      fill(id, rows.map((r) => r.map(value))),
      put(id, total, 8, formula(`=SUM(I3:I${total})`)),
      dropdown(id, 2, total, 5, STATUSES), dropdown(id, 2, total, 6, METHODS), dropdown(id, 2, total, 9, FORM_STATES), dropdown(id, 2, total, 10, FORM_STATES),
      bold(id, 0, 2), bold(id, total, total + 1), dollars(id, 8, 2, 300),
      rule(0, "FULL PAID", "B6D7A8"), rule(1, "DEPOSIT PAID", "FFE599"), rule(2, "NOT PAID", "EA9999"), rule(3, "OVERDUE", "EA9999"), rule(4, "INVOICE SENT", "F9CB9C"), rule(5, "CANCELLED", "D9D9D9"),
      ...widths(id, [36, 160, 220, 160, 220, 130, 130, 80, 90, 120, 160, 300]),
    ],
  };
}

/** Costs are typed here by people; the Summary tab reads the totals. Same headings as 2026. */
export function newExpensesTab(id: number, title: string, year: number): SheetRequest[] {
  const [end, side] = [41, 31]; // rows (from 0) of the totals
  const cells: object[][] = Array.from({ length: end + 3 }, () => Array.from({ length: 13 }, () => ({})));
  const write = (row: number, col: number, words: string[]) => words.forEach((w, i) => { if (w) cells[row][col + i] = value(w); });
  write(0, 0, ["Expense", "Amount", "Status", "", "Guest", "Date", "Time", "Amount", "Status", "", "Teacher", "Amount", "Status"]);
  write(end, 0, ["TOTAL EXPENSES:"]); cells[end][1] = formula(`=SUM(B2:B${end})`);
  write(end + 2, 0, [`${year} LEFTOVER:`]);
  write(14, 4, ["TOTAL GUESTS COST:"]); cells[14][7] = formula("=SUM(H2:H14)");
  write(16, 4, ["Staff Referrals"]); write(17, 4, ["Person", "Amount", "", "Status"]);
  write(side, 4, ["TOTAL LOSS:"]); cells[side][5] = formula(`=SUM(F19:F${side})`);
  write(side, 10, ["TOTAL WAGES:"]); cells[side][11] = formula(`=SUM(L2:L${side})`);
  const paid = ["Paid", "Reimbursed", "Not Paid"];
  return [
    addTab(id, title, 200, 13, 1), fill(id, cells),
    bold(id, 0, 1, 0, 13), bold(id, end, end + 3, 0, 1), bold(id, 14, 15, 4, 5), bold(id, 16, 18, 4, 8), bold(id, side, side + 1, 4, 13),
    dropdown(id, 1, end, 2, paid), dropdown(id, 1, 14, 8, paid), dropdown(id, 18, side, 7, paid), dropdown(id, 1, side, 12, paid),
    dollars(id, 1, 1, end + 3), dollars(id, 7, 1, 15), dollars(id, 5, 18, side + 1), dollars(id, 11, 1, side + 1),
    ...widths(id, [280, 100, 110, 30, 170, 90, 70, 90, 110, 30, 150, 90, 110]),
  ];
}

/** An existing tab whose week now has dates: its name, and the due date if nobody typed one. */
export const dateTab = (tab: Tab, week: CampWeekSetting, rename: boolean): SheetRequest[] => [
  ...(rename ? [{ updateSheetProperties: { properties: { sheetId: tab.id, title: tabTitle(week) }, fields: "title" } }] : []),
  ...(!week.name && /^payments due:?$/i.test(text(tab.rows[0]?.[0])) ? [put(tab.id, 0, 0, value(dueHeading(week)))] : []),
];

type Shown = { title: string; view: WeekTab };
const quoted = (title: string) => `'${title.replace(/'/g, "''")}'`;
const below = (w: Shown, col: number) => `${quoted(w.title)}!${letter(col)}${w.view.head + 2}:${letter(col)}`;
const REGISTERED = (w: Shown) => `COUNTIFS(${below(w, w.view.col.student)},"<>",${below(w, w.view.col.status)},"<>CANCELLED")`;
function studentCount(weeks: Shown[]): string {
  const stack = (get: (v: WeekTab) => number) => `{${weeks.map((w) => below(w, get(w.view))).join(";")}}`;
  const names = stack((v) => v.col.student), states = stack((v) => v.col.status);
  const emails = stack((v) => v.col.email);
  // With the parent's email, so two students with the same name count as two.
  return `=IFERROR(COUNTUNIQUE(FILTER(ARRAYFORMULA(LOWER(TRIM(${names})&"|"&TRIM(${emails}))),${names}<>"",${states}<>"CANCELLED")),0)`;
}

const rowOf = (tab: Tab, col: number, label: RegExp) => tab.rows.findIndex((r) => label.test(text(r[col])));

/**
 * The camp's own Expenses tab, which has its totals on it. Fills in the two
 * counts and the estimate. Null if it isn't laid out like that; then the totals
 * go on a Summary tab instead.
 */
export function fillExpenses(tab: Tab, weeks: Shown[], owedCents: number): SheetRequest[] | null {
  const signups = rowOf(tab, 0, /^total signups/i), registrations = rowOf(tab, 0, /^total registrations/i);
  const estimate = rowOf(tab, 0, /^estimated total revenue/i), revenue = rowOf(tab, 0, /^current total revenue/i);
  if ([signups, registrations, estimate, revenue].some((r) => r < 0)) return null;
  const referrals = rowOf(tab, 4, /^total loss/i);
  return [
    put(tab.id, signups, 1, formula(studentCount(weeks))),
    put(tab.id, registrations, 1, formula(`=${weeks.map(REGISTERED).join("+")}`)),
    // What has come in, plus what families still owe.
    put(tab.id, estimate, 1, formula(`=B${revenue + 1}+${owedCents / 100}${referrals >= 0 ? `-F${referrals + 1}` : ""}`)),
  ];
}

/** A line for a week added after the Expenses tab was made. Returns the tab as it is afterwards. */
export function addRevenueLine(tab: Tab, week: Shown): { requests: SheetRequest[]; tab: Tab } {
  const isLine = (r: Cell[]) => /^week \d+ revenue/i.test(text(r[0]));
  const first = tab.rows.findIndex(isLine);
  const count = tab.rows.filter(isLine).length;
  const revenue = rowOf(tab, 0, /^current total revenue/i);
  if (first < 0 || revenue < 0) return { requests: [], tab };
  const at = first + count;
  const label = `WEEK ${count + 1} REVENUE:`;
  const rows = [...tab.rows.slice(0, at), [label], ...tab.rows.slice(at)];
  return {
    tab: { ...tab, rows },
    requests: [
      { insertDimension: { range: { sheetId: tab.id, dimension: "ROWS", startIndex: at, endIndex: at + 1 }, inheritFromBefore: true } },
      put(tab.id, at, 0, value(label)),
      put(tab.id, at, 1, formula(`=${quoted(week.title)}!${letter(week.view.col.net)}${week.view.total + 1}`)),
      put(tab.id, revenue + 1, 1, formula(`=SUM(B${first + 1}:B${at + 1})`)),
    ],
  };
}

/** The whole Summary tab belongs to the website, so it's written fresh each time something in it changes. */
export function summaryRows(year: number, weeks: { label: string; title: string; view: WeekTab }[], expenses: string, owedCents: number): object[][] {
  const cost = (label: string, from: string, to: string, index: number) => `=IFERROR(VLOOKUP("${label}*",${quoted(expenses)}!${from}:${to},${index},FALSE),0)`;
  const line = (label: string, f?: string) => [value(label), ...(f ? [formula(f)] : [])];
  const first = 5;
  const last = first + weeks.length - 1;
  const at = last + 2; // the first money row
  return [
    line(`${year} SUMMARY`),
    line(`The website fills in this whole tab, so don't type here. Costs go on the "${expenses}" tab.`),
    [],
    ["WEEK", "REGISTRATIONS", "FULLY PAID", "REVENUE"].map(value),
    ...weeks.map((w) => [
      value(w.label),
      formula(`=${REGISTERED(w)}`),
      formula(`=COUNTIFS(${below(w, w.view.col.student)},"<>",${below(w, w.view.col.status)},"FULL PAID")`),
      formula(`=SUMIFS(${below(w, w.view.col.net)},${below(w, w.view.col.student)},"<>")`),
    ]),
    [],
    line("CURRENT TOTAL REVENUE:", `=SUM(D${first}:D${last})`),
    [value("STILL OWED BY FAMILIES:"), value(owedCents / 100)],
    line("ESTIMATED TOTAL REVENUE:", `=B${at}+B${at + 1}`),
    [],
    line("EXPENSES:", cost("TOTAL EXPENSES", "A", "B", 2)),
    line("GUESTS:", cost("TOTAL GUESTS COST", "E", "H", 4)),
    line("WAGES:", cost("TOTAL WAGES", "K", "L", 2)),
    line("STAFF REFERRALS:", cost("TOTAL LOSS", "E", "F", 2)),
    line("TOTAL COSTS:", `=SUM(B${at + 4}:B${at + 7})`),
    line(`${year} LEFTOVER:`, cost(`${year} LEFTOVER`, "A", "B", 2)),
    [],
    line("PROJECTED NET PROFIT:", `=B${at + 2}-B${at + 8}`),
    line("PROJECTED CO-PREZ TAKEAWAY:", `=(B${at + 11}-B${at + 9})/3`),
    line("CURRENT CO-PREZ TAKEAWAY:", `=(B${at}-B${at + 8}-B${at + 9})/3`),
    [],
    line("TOTAL SIGNUPS:", studentCount(weeks)),
    line("TOTAL REGISTRATIONS:", `=SUM(B${first}:B${last})`),
  ];
}
export const newSummaryTab = (id: number, title: string): SheetRequest[] => [addTab(id, title, 100, 4), ...widths(id, [270, 140, 120, 120])];
export function writeSummary(id: number, rows: object[][]): SheetRequest[] {
  const weeks = rows.findIndex((r, i) => i > 3 && !r.length); // the blank line after the weeks
  return [
    { updateCells: { range: { sheetId: id }, fields: "userEnteredValue,userEnteredFormat" } },
    fill(id, rows),
    bold(id, 0, 1, 0, 4), bold(id, 3, 4, 0, 4), bold(id, 4, rows.length, 0, 1),
    dollars(id, 3, 4, weeks), dollars(id, 1, weeks, rows.length - 3),
  ];
}

/** A new form's sheet has no PAYMENT column. It goes second, where it was in 2026. */
export function addPaymentColumn(tab: Tab): SheetRequest[] {
  const col = trackerColumns(tab.rows[0] ?? []);
  if (col.payment >= 0 || col.student < 0 || (col.email < 0 && col.parentEmail < 0)) return [];
  return [
    { insertDimension: { range: { sheetId: tab.id, dimension: "COLUMNS", startIndex: 1, endIndex: 2 }, inheritFromBefore: false } },
    put(tab.id, 0, 1, value("PAYMENT")),
    dropdown(tab.id, 1, 1000, 1, ["FULL PAID", "DEPOSIT PAID", "NOT PAID", "CANCELLED"]),
  ];
}

// --- Filling the tabs in -------------------------------------------------

export type PlannedWeek = { week: CampWeekSetting; view: WeekTab; /** Payments were due before today. */ late: boolean; /** Camp hasn't finished, so new sign-ups are added. */ add: boolean };
export type Plan = { requests: SheetRequest[]; /** In plain words, for the log and for checking. */ changes: string[]; /** Things a person should look at. */ notes: string[]; owedCents: number };

/** Whether a student who hasn't paid should stay off a week's tab for now. */
export type Hold = (s: Person, weekId: string) => boolean;
/** A Zelle payment the website put on a week's tab. */
export type ZelleIn = { weekId: string; name: string; email: string; cents: number };
/** `ours`: 2027 on, where the website keeps the week tabs. In 2026 people did, so it only fills gaps. */
export function planChanges(signups: Signup[], weeks: PlannedWeek[], tracker: Tab, ours: boolean, hold: Hold = () => false, zelle: ZelleIn[] = []): Plan {
  const requests: SheetRequest[] = [];
  const changes: string[] = [];
  const notes: string[] = [];
  let owedCents = 0;
  const toAdd = new Map<string, { s: Signup; w: SignupWeek }[]>();
  const paymentCol = trackerColumns(tracker.rows[0] ?? []).payment;
  const byId = new Map(weeks.map((w) => [w.week.id, w]));
  const rowSays = (r: WeekRow | undefined): Level => (r ? levelOf(r) : "none");

  // Who each row on the week tabs is.
  const rowsOf = new Map<Signup, Map<string, WeekRow>>(signups.map((s) => [s, new Map()]));
  const sharesEmail = (s: Signup, row: WeekRow) => s.emails.some((e) => row.emails.includes(e));
  const sameName = (s: Signup, row: WeekRow) => normalizeChildName(s.name) === normalizeChildName(row.name);
  // Surest first, so of two students with the same name each gets their own row.
  const rules: ((s: Signup, row: WeekRow) => boolean)[] = [
    (s, row) => sameName(s, row) && sharesEmail(s, row),
    (s, row) => samePerson(s, row) && sharesEmail(s, row),
    (s, row) => sameName(s, row) && samePerson(s, row) && sameParent(s.parentName, row.parent),
    // Typed by hand with an email or parent the website doesn't know. Not when the name could be either of two students.
    (s, row) => sameName(s, row) && samePerson(s, row) && (!row.emails.length || !row.parent || !s.parentName || !ours) && signups.filter((x) => sameName(x, row)).length === 1,
  ];
  const placed = new Set<WeekRow>();
  for (const rule of rules) for (const w of weeks) for (const row of w.view.people) {
    if (placed.has(row)) continue;
    const s = signups.find((x) => !rowsOf.get(x)!.has(w.week.id) && rule(x, row));
    if (s) { rowsOf.get(s)!.set(w.week.id, row); placed.add(row); }
  }

  if (ours) for (const w of weeks) for (const row of w.view.people) {
    if (!placed.has(row) && !row.emails.length) notes.push(`${row.name} on the ${w.view.tab.title} tab has no parent email. Add it so they show on the admin page and their parent can make an account.`);
  }
  /** What they used at checkout, and what they typed on the form if that's different. */
  const codesOf = (s: Signup, w: SignupWeek) => {
    const used = w.card?.codes ?? [];
    return [...used, ...(s.code && !used.some((c) => c.toLowerCase() === s.code.toLowerCase()) ? [s.code] : [])].join(", ");
  };

  for (const s of signups) {
    const rows = rowsOf.get(s)!;
    // On another week's tab than the one they signed up for: somebody moved them.
    const moved = Array.from(rows.keys()).filter((id) => !s.weeks.some((w) => w.weekId === id));
    const outcome = new Map<string, { level: Level; cancelled: boolean }>();

    for (const w of s.weeks) {
      const here = byId.get(w.weekId);
      if (!here) continue;
      const tabWeek = rows.has(w.weekId) ? w.weekId : w.cancelled ? undefined : moved.shift();
      if (ours && tabWeek && tabWeek !== w.weekId) notes.push(`${s.name} signed up for ${here.view.tab.title} but is on the ${byId.get(tabWeek)!.view.tab.title} tab, so the website treats them as moved. If they're in both weeks, add them to ${here.view.tab.title} too.`);
      const row = tabWeek ? rows.get(tabWeek) : undefined;
      // Not on the sheet at all yet, so not in its totals either.
      if (ours && !row && !w.cancelled && !w.card && w.paid === "none" && hold(s, w.weekId)) continue;
      const { view } = tabWeek ? byId.get(tabWeek)! : here;
      const { col, tab } = view;
      const set = (r: WeekRow, c: number, v: Cell, what: string) => {
        if (c < 0) return;
        requests.push(put(tab.id, r.at, c, value(v)));
        changes.push(`${tab.title}: ${s.name}, ${what} → ${v}`);
      };

      const onlyCard = row?.method.toLowerCase() === "stripe";
      const gaveBack = ours && w.card?.refunded === true && (!row || onlyCard);
      const cancelled = w.cancelled || gaveBack || row?.status === "CANCELLED";
      const level = higher(w.paid, rowSays(row));
      outcome.set(w.weekId, { level, cancelled });
      const settled = cancelled || level === "full" || row?.status === "FINANCIAL AID";
      if (!settled) owedCents += level === "deposit" ? w.dueCents || Math.max(0, w.priceCents - 15_000) : w.priceCents;

      if (!row) {
        if (here.add && !cancelled) toAdd.set(w.weekId, [...(toAdd.get(w.weekId) ?? []), { s, w }]);
        continue;
      }

      if (ours && cancelled && row.status !== "CANCELLED") set(row, col.status, "CANCELLED", "status");
      const canRaise = level === "full" ? ["", "NOT PAID", "DEPOSIT PAID", "INVOICE SENT", "OVERDUE"] : ["", "NOT PAID"];
      // Zelle or a check first, then a card: the two are added together, so the first amount has to be there.
      const firstNet = row.net === "" ? NaN : Number(row.net.replace(/[$,\s]/g, ""));
      const mixing = w.card !== null && row.method !== "" && !/stripe/i.test(row.method);
      const noFirst = ours && mixing && level === "full" && rowSays(row) === "deposit" && !Number.isFinite(firstNet);
      if (noFirst) notes.push(`${s.name} paid the rest for ${tab.title} by card, but Net doesn't say how much their ${row.method} deposit was. Type it in, and the website will add the card payment.`);
      const waiting = (w.card !== null && w.card.net === null) || noFirst; // Stripe hasn't worked out its fee yet; next time
      const raise = !cancelled && !waiting && RANK[level] > RANK[rowSays(row)] && canRaise.includes(row.status);
      let status = row.status;
      if (raise) status = level === "full" ? "FULL PAID" : "DEPOSIT PAID";
      else if (ours && !row.status && !cancelled && level === "none") status = "NOT PAID";
      const { late } = tabWeek ? byId.get(tabWeek)! : here;
      if (ours && !settled && late && ["NOT PAID", "DEPOSIT PAID", "INVOICE SENT"].includes(status)) {
        // OVERDUE takes the place of DEPOSIT PAID, so something else has to show there was a deposit.
        if (level === "deposit" && w.paid === "none" && !row.method && !row.net) notes.push(`${s.name} is late paying the rest for ${tab.title}. Fill in how they paid the deposit, and the website will mark them OVERDUE.`);
        else status = "OVERDUE";
      } else if (ours && !settled && !late && status === "OVERDUE" && dueDate(view, byId.get(tabWeek!)!.week)) status = level === "deposit" ? "DEPOSIT PAID" : "NOT PAID"; // the due date moved
      if (!(ours && cancelled) && status !== row.status) set(row, col.status, status, "status");

      const card = w.card;
      if (card && card.net !== null) {
        const net = Number(row.net.replace(/[$,\s]/g, ""));
        const same = row.net !== "" && Math.abs(net - card.net) < 0.005;
        if (!row.method && (raise || ours)) {
          set(row, col.method, "Stripe", "method");
          if (!row.net) set(row, col.net, card.net, "net");
        } else if (onlyCard && !same) {
          // Somebody marked it full after a card deposit: the rest came another way, so the amount is theirs.
          const theirs = RANK[rowSays(row)] > RANK[card.level] && !card.refunded;
          if (!row.net || (!theirs && (ours || raise))) set(row, col.net, card.net, "net");
        } else if (ours && same && level === "full" && card.level === "deposit") {
          notes.push(`${s.name} is FULL PAID on the ${tab.title} tab, but Net only has their card deposit. Add how the rest was paid, and the new total.`);
        } else if (raise && row.method && !/stripe/i.test(row.method) && Number.isFinite(net)) {
          // A Zelle or check deposit, then the rest by card.
          set(row, col.method, `${row.method}, Stripe`, "method");
          set(row, col.net, Math.round((net + card.net) * 100) / 100, "net");
        } else if (ours && card.back > 0 && /^(stripe, zelle|zelle, stripe)$/i.test(row.method)) {
          // Some of the card payment was given back, maybe after the two were added together.
          const byZelle = zelle.filter((z) => z.weekId === w.weekId && s.emails.includes(z.email) && normalizeChildName(z.name) === normalizeChildName(s.name)).reduce((t, z) => t + z.cents, 0) / 100;
          const both = Math.round((byZelle + card.net) * 100) / 100, extra = net - both;
          if (byZelle && extra >= 0.005 && extra < card.back + 0.005) set(row, col.net, both, "net");
          else if (!byZelle || Math.abs(extra) >= 0.005) notes.push(`${s.name} got $${card.back.toFixed(2)} back on their card. Check that Net on the ${tab.title} tab has that taken off.`);
        }
      }
      // Paid before their form arrived, or added by hand: fill in what's still blank.
      if (ours) for (const [c, v, what] of [[col.parent, s.parentName, "parent"], [col.email, s.parentEmail, "parent email"], [col.studentEmail, s.studentEmail, "student email"], [col.notes, s.notes, "notes"]] as const) {
        if (c >= 0 && v && !text(tab.rows[row.at][c])) set(row, c, v, what);
      }
      const code = col.code >= 0 ? text(tab.rows[row.at][col.code]) : "";
      const codes = ours ? codesOf(s, w) : (card?.codes ?? []).join(", ");
      // Not over something a person typed, only over what came from the form.
      if (codes && codes !== code && (!code || (ours && code === s.code))) set(row, col.code, codes, "code");
      for (const [done, cell, c, what] of [[s.health, row.health, col.health, "health form"], [s.questionnaire, row.questionnaire, col.questionnaire, "questionnaire"]] as const) {
        if (done && cell.toLowerCase() !== "completed") set(row, c, "Completed", what);
        else if (done === false && !cell && ours && !cancelled) set(row, c, "Not Completed", what);
      }
    }

    // The sign-up tab has one payment status for all of a row's weeks: the furthest behind.
    for (const r of s.rows) {
      if (paymentCol < 0 || !r.weekIds.length || r.payment.includes("CANCEL")) continue;
      const found = r.weekIds.map((id) => outcome.get(id));
      if (found.some((o) => !o)) continue;
      const going = found.filter((o) => !o!.cancelled).map((o) => o!.level);
      const say = !going.length ? (ours ? "CANCELLED" : "") : { full: "FULL PAID", deposit: "DEPOSIT PAID", none: ours ? "NOT PAID" : "" }[going.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b))];
      const better = say === "CANCELLED" || (say === "NOT PAID" ? !r.payment : say !== "" && RANK[classifyPayment(say)] > RANK[classifyPayment(r.payment)]);
      if (!better) continue;
      requests.push(put(tracker.id, r.at, paymentCol, value(say)));
      changes.push(`${tracker.title}: ${s.name}, payment → ${say}`);
    }
  }

  // New rows last: they move the rows below them.
  for (const [weekId, list] of Array.from(toAdd)) {
    const { view, late } = byId.get(weekId)!;
    const { col, tab, head, people } = view;
    const from = (people.length ? people[people.length - 1].at : head) + 1;
    const total = view.total < 0 ? Infinity : view.total;
    const extra = Math.max(0, list.length + 1 - (total - from));
    // Below the first free row when there is one, so sums that start there still do.
    const at = Math.min(from + 1, total);
    if (extra) requests.push({ insertDimension: { range: { sheetId: tab.id, dimension: "ROWS", startIndex: at, endIndex: at + extra }, inheritFromBefore: true } });
    const width = Math.max(...Object.values(col)) + 1;
    const across = { startColumnIndex: 0, endColumnIndex: width };
    if (people.length || extra) {
      const like = people.length ? people[0].at : from;
      // Dropdowns, and the row colors when rows were added past where those stop.
      for (const pasteType of ["PASTE_DATA_VALIDATION", ...(extra ? ["PASTE_CONDITIONAL_FORMATTING"] : [])]) {
        requests.push({ copyPaste: {
          source: { sheetId: tab.id, startRowIndex: like, endRowIndex: like + 1, ...across }, destination: { sheetId: tab.id, startRowIndex: from, endRowIndex: from + list.length, ...across }, pasteType,
        } });
      }
    }
    const lastNumber = Math.max(people.length, ...people.map((p) => Number(tab.rows[p.at][0]) || 0));
    requests.push({ updateCells: {
      start: { sheetId: tab.id, rowIndex: from, columnIndex: 0 }, fields: "userEnteredValue",
      rows: list.map(({ s, w }, i) => {
        const cells: object[] = Array.from({ length: width }, () => ({}));
        const write = (c: number, v: Cell | null) => { if (c >= 0 && v !== null && v !== "") cells[c] = value(v); };
        const form = (done: boolean | null) => (done === null ? null : done ? "Completed" : "Not Completed");
        write(col.number, lastNumber + i + 1);
        write(col.parent, s.parentName); write(col.email, s.parentEmail); write(col.student, s.name); write(col.studentEmail, s.studentEmail);
        write(col.status, w.paid === "full" ? "FULL PAID" : late ? "OVERDUE" : w.paid === "deposit" ? "DEPOSIT PAID" : "NOT PAID");
        if (w.card && !w.card.refunded) { write(col.method, "Stripe"); write(col.net, w.card.net); }
        write(col.code, codesOf(s, w)); write(col.health, form(s.health)); write(col.questionnaire, form(s.questionnaire)); write(col.notes, s.notes);
        return { values: cells };
      }),
    } });
    if (view.total >= 0 && col.net >= 0) requests.push(put(tab.id, view.total + extra, col.net, formula(`=SUM(${letter(col.net)}${head + 2}:${letter(col.net)}${view.total + extra})`)));
    list.forEach(({ s, w }) => changes.push(`${tab.title}: added ${s.name} (${w.paid})`));
  }
  return { requests, changes, notes, owedCents };
}

export const isOnSheet = (week: CampWeekSetting) => isShown(week.location) && week.status !== "hidden";

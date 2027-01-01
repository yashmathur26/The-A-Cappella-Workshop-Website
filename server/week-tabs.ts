import { normalizeChildName, type SheetRow, type SignupPerson } from "./balance";
import { levelOf, samePerson, type WeekRow } from "./expenses-plan";
import { groupFamilies, sameParent } from "./families";

/** One student's row on a week's tab, where people type Zelle and check payments. */
export type TabRow = { weekId: string; title: string; year: number; row: WeekRow };

/**
 * Turns the week tabs into sign-ups, matched to the ones already known, so a
 * payment typed on a tab counts on the admin page and the parent's dashboard.
 * Somebody who's only on a tab becomes a sign-up of their own.
 */
export function tabSignups(tabs: TabRow[], people: SignupPerson[]): SheetRow[] {
  return Array.from(new Set(tabs.map((t) => t.year))).flatMap((year) => oneSummer(tabs.filter((t) => t.year === year), people, year));
}

function oneSummer(tabs: TabRow[], everyone: SignupPerson[], year: number): SheetRow[] {
  const people = everyone.filter((p) => p.season === year || p.weekIds.some((w) => tabs.some((t) => t.weekId === w)));
  const families = groupFamilies(people);
  const emailsOf = (p: SignupPerson) => [...p.emails, ...(p.alsoEmails ?? [])];

  /** The same rules the expenses sheet uses to tell whose row is whose. */
  const recordsOf = (row: WeekRow): SignupPerson[] => {
    const shares = people.filter((p) => emailsOf(p).some((e) => row.emails.includes(e)) && samePerson({ name: p.child, emails: emailsOf(p) }, row));
    const child = normalizeChildName(row.name);
    let found = shares;
    if (!found.length && child.includes(" ")) {
      const named = people.filter((p) => p.emails.length && normalizeChildName(p.child) === child);
      found = named.filter((p) => p.parents.some((x) => sameParent(x, row.parent)));
      if (!found.length && new Set(named.map((p) => families.of(p.emails[0]))).size === 1 && (!row.emails.length || !row.parent || named.every((p) => !p.parents.length))) found = named;
    }
    if (!found.length) return [];
    // And that student's other records, like a card payment from the other parent.
    const family = found.filter((p) => p.emails.length).map((p) => families.of(p.emails[0]));
    return people.filter((p) => found.includes(p) || (p.emails.length > 0 && family.includes(families.of(p.emails[0])) && samePerson({ name: p.child, emails: p.emails }, { name: found[0].child, emails: p.emails })));
  };

  const placed = tabs.map((t) => {
    const records = recordsOf(t.row);
    const main = records.find((p) => p.card) ?? records[0];
    return { ...t, name: main?.child || t.row.name, known: Array.from(new Set(records.flatMap((p) => p.weekIds))), emails: Array.from(new Set([...(main?.emails ?? []), ...records.flatMap((p) => p.emails), ...t.row.emails])) };
  });
  const same = (a: (typeof placed)[number], b: (typeof placed)[number]) => normalizeChildName(a.name) === normalizeChildName(b.name) && a.emails.some((e) => b.emails.includes(e));
  const read = new Set(tabs.map((t) => t.weekId));
  const taken = new Set<string>();

  return placed.filter((p) => p.emails.length).map((p) => {
    // On another week's tab than the one they signed up for: somebody moved them, so it's about the week they signed up for.
    let weekId = p.weekId;
    if (p.known.length && !p.known.includes(weekId)) {
      const from = p.known.find((w) => read.has(w) && !taken.has(`${p.emails[0]}|${p.name}|${w}`) && !placed.some((o) => o.weekId === w && same(o, p)));
      if (from) { weekId = from; taken.add(`${p.emails[0]}|${p.name}|${from}`); }
    }
    const level = levelOf(p.row);
    return {
      at: -1, emails: p.emails, weekIds: [weekId], studentName: p.name, parentName: p.row.parent, parentEmail: p.row.emails[0] ?? "", studentEmail: "", code: "", notes: "", timestamp: "", season: year,
      payment: p.row.status === "CANCELLED" ? "CANCELLED" : { full: "FULL PAID", deposit: "DEPOSIT PAID", none: "NOT PAID" }[level],
      tab: { status: p.row.status, method: p.row.method, netCents: Math.round(Number(p.row.net.replace(/[$,\s]/g, "")) * 100) || 0, ...(weekId !== p.weekId && { movedTo: p.title, movedToId: p.weekId }) },
    };
  });
}

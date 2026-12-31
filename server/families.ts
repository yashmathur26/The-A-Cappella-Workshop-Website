import { normalizeChildName, type SignupPerson } from "./balance";

/**
 * Tells two students with the same name apart.
 *
 * The same full name is one student only when something else ties the records
 * together: a shared email, the same student email or parent's name, or a card payment and a
 * form for the same week that are plainly two halves of one sign-up. Give it
 * one summer's records at a time, so different summers never mix.
 */
export type Families = { same(emailA: string, emailB: string): boolean; /** One value per family. */ of(email: string): string };

const words = (name: string) => normalizeChildName(name).split(" ").filter(Boolean);
/** "Jennifer J. Zacharis" and "Jennifer Zacharis". Needs a first and last name. */
export function sameParent(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  return x.length > 1 && y.length > 1 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

export function groupFamilies(people: SignupPerson[]): Families {
  const parent = new Map<string, string>();
  const of = (email: string): string => { const up = parent.get(email) ?? email; return up === email ? email : of(up); };
  const join = (a: string, b: string) => { if (of(a) !== of(b)) parent.set(of(a), of(b)); };

  const byChild = new Map<string, SignupPerson[]>();
  for (const p of people) {
    if (!p.emails.length) continue;
    // Two parents on one record are one family, and so is the email typed on the form by whoever paid.
    for (const e of [...p.emails, ...(p.alsoEmails ?? [])]) join(e, p.emails[0]);
    const child = normalizeChildName(p.child);
    if (child.includes(" ")) byChild.set(child, [...(byChild.get(child) ?? []), p]);
  }
  for (const list of Array.from(byChild.values())) {
    list.forEach((a, i) => {
      for (const b of list.slice(i + 1)) if ((a.studentEmail && a.studentEmail === b.studentEmail) || a.parents.some((x) => b.parents.some((y) => sameParent(x, y)))) join(a.emails[0], b.emails[0]);
    });
    // Paid from one email, filled the form in with another. Only when there's no doubt which belongs to which.
    const groups = new Map<string, SignupPerson[]>();
    for (const p of list) groups.set(of(p.emails[0]), [...(groups.get(of(p.emails[0])) ?? []), p]);
    const all = Array.from(groups.values());
    const paidOnly = all.filter((g) => g.every((p) => p.card)), formOnly = all.filter((g) => g.every((p) => !p.card));
    const weeks = (g: SignupPerson[]) => g.flatMap((p) => p.weekIds ?? []);
    if (paidOnly.length === 1 && formOnly.length === 1 && weeks(paidOnly[0]).some((w) => weeks(formOnly[0]).includes(w))) join(paidOnly[0][0].emails[0], formOnly[0][0].emails[0]);
  }
  return { of, same: (a, b) => of(a) === of(b) };
}

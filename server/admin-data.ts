import type Stripe from "stripe";
import type { AdminLinks, AdminPerson, AdminStudent, AdminStudents, AdminWeek } from "@shared/admin";
import { formsLeft, healthOf, isOptional } from "@shared/parent-forms";
import { isShown, LOCATIONS } from "@shared/site-settings";
import { getCampLocationName, getCampWeekLabel } from "@shared/camp-week-labels";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyPayment, computeEveryone, normalizeChildName, type SheetRow } from "./balance";
import { groupFamilies } from "./families";
import { formNames } from "./google-forms";
import { seasonOf } from "./parent-sync";
import { dbAsServer } from "./supabase";

async function readAll(page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>) {
  const rows: any[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await page(from, from + 499);
    if (error) throw new Error(error.message);
    rows.push(...data!);
    if (data!.length < 500) return rows;
  }
}

export async function listUsers(): Promise<any[]> {
  const users: any[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await dbAsServer().auth.admin.listUsers({ page, perPage: 500 });
    if (error) throw new Error(error.message);
    users.push(...data.users);
    if (data.users.length < 500) return users;
  }
}

/** Everyone who has ever made an account. */
export async function loadPeople(db: SupabaseClient): Promise<AdminPerson[]> {
  const users = await listUsers();
  const profiles = new Map((await readAll((a, b) => db.from("profiles").select("id, full_name, is_admin").order("id").range(a, b))).map((p) => [p.id, p]));
  return users
    .map((u): AdminPerson => {
      const p = profiles.get(u.id);
      const providers: string[] = u.app_metadata?.providers ?? [];
      return {
        id: u.id, email: u.email ?? "", name: p?.full_name ?? "",
        signsInWith: u.app_metadata?.needs_setup === true && !providers.includes("google") ? ["Nothing yet, they haven't finished their account"] : providers.map((x) => (x === "google" ? "Google" : "Email")),
        joinedAt: u.created_at, lastSignInAt: u.last_sign_in_at ?? null, confirmed: Boolean(u.email_confirmed_at), isAdmin: p?.is_admin === true,
      };
    })
    .sort((a, b) => (b.lastSignInAt ?? "").localeCompare(a.lastSignInAt ?? ""));
}

/** Form answers for families with an account, by "<email>|<child>|<season>". */
export async function loadFormAnswers(db: SupabaseClient) {
  const [campers, forms] = await Promise.all([
    readAll((a, b) => db.from("campers").select("id, name_key, profiles(email, full_name)").order("id").range(a, b)),
    readAll((a, b) => db.from("camper_forms").select("*").order("id").range(a, b)),
  ]);
  const byCamper = new Map<string, any[]>();
  for (const f of forms) byCamper.set(f.camper_id, [...(byCamper.get(f.camper_id) ?? []), f]);
  return new Map(campers.map((c) => [`${c.profiles?.email}|${c.name_key}`, { parent: c.profiles, forms: byCamper.get(c.id) ?? [] }]));
}

export type FormAnswers = Awaited<ReturnType<typeof loadFormAnswers>>;
export type Everyone = Awaited<ReturnType<typeof computeEveryone>>;
let everyone: { data: Everyone; at: number } | null = null;
let loading: Promise<Everyone> | null = null;

export async function loadEveryone(stripe: Stripe, fresh: boolean): Promise<{ data: Everyone; at: number }> {
  if (everyone && !fresh && Date.now() - everyone.at < 5 * 60_000) return everyone;
  loading ??= computeEveryone(stripe).finally(() => { loading = null; });
  return (everyone = { data: await loading, at: Date.now() });
}

/** Something changed, so the next look is a fresh one. */
export const forgetEveryone = () => { everyone = null; };

const weekSeason = (weekId: string) => seasonOf(weekId, getCampWeekLabel(weekId));
const rowSeason = (r: SheetRow) => r.season ?? (Number(r.timestamp.match(/\b20\d\d\b/)?.[0]) || null);

/** Only one summer's records. Summers are kept completely apart, even for a family who comes back. */
export function forSummer(everyone: Everyone, year: number): Everyone {
  const mine = (weekId: string) => weekSeason(weekId) === year;
  return {
    results: everyone.results.map((r) => ({ ...r, history: r.history.filter((h) => mine(h.weekId)), items: r.items.filter((i) => mine(i.weekId)) })).filter((r) => r.history.length),
    sheet: { ...everyone.sheet, rows: everyone.sheet.rows.filter((r) => (r.weekIds.length ? r.weekIds.some(mine) : rowSeason(r) === year)).map((r) => ({ ...r, weekIds: r.weekIds.filter(mine) })) },
    people: everyone.people.filter((p) => (p.weekIds.length ? p.weekIds.some(mine) : p.season === year)).map((p) => ({ ...p, weekIds: p.weekIds.filter(mine) })),
  };
}

/** One entry per student per summer, from the same Stripe and tracker-sheet records the balance page uses. */
export function groupStudents(everyone: Everyone): Omit<AdminStudent, "account">[] {
  const years = new Set([...everyone.results.flatMap((r) => r.history.map((h) => weekSeason(h.weekId))), ...everyone.sheet.rows.flatMap((r) => (r.weekIds.length ? r.weekIds.map(weekSeason) : rowSeason(r) ?? []))]);
  return Array.from(years).sort((a, b) => a - b).flatMap((year) => groupSummer(forSummer(everyone, year)).map((s) => ({ ...s, id: `${year}|${s.id}` })));
}

function groupSummer({ results, sheet, people }: Everyone): Omit<AdminStudent, "account">[] {
  const families = groupFamilies(people);
  const idOf = (email: string, name: string) => `${families.of(email)}|${normalizeChildName(name)}`;
  const paidOnSheet = new Set(sheet.rows.filter((r) => classifyPayment(r.payment) === "full" && r.emails.length)
    .flatMap((r) => r.weekIds.map((w) => `${idOf(r.emails[0], r.studentName)}|${w}`)));

  type Draft = Omit<AdminStudent, "account" | "weeks"> & { weeks: Map<string, AdminWeek> };
  const students = new Map<string, Draft>();
  const studentFor = (email: string, name: string) => {
    const id = idOf(email, name);
    let s = students.get(id);
    if (!s) students.set(id, (s = { id, name: name || "Name not given", emails: [], signedUpAt: null, weeks: new Map() }));
    if (!s.emails.includes(email)) s.emails.push(email);
    return s;
  };

  // Card payments first: where two parents' records differ, that one is exact.
  const rank = { stripe: 0, mixed: 0, sheet: 1, none: 2 } as const;
  for (const r of [...results].sort((a, b) => rank[a.source] - rank[b.source])) {
    const due = new Map(r.items.map((i) => [i.id, i.balanceDueCents]));
    for (const h of r.history) {
      const s = studentFor(r.parentEmail, h.studentName);
      if (r.signedUpAt && (!s.signedUpAt || r.signedUpAt < s.signedUpAt)) s.signedUpAt = r.signedUpAt;
      if (s.weeks.has(h.weekId)) continue;
      const dueCents = due.get(h.id) ?? 0;
      s.weeks.set(h.weekId, {
        weekId: h.weekId, label: h.weekLabel, location: h.locationName, season: seasonOf(h.weekId, h.weekLabel),
        paidCents: h.amountPaidCents, dueCents, signedUpAt: h.signedUpAt, status: dueCents > 0 ? "deposit" : "paid",
        ...(h.discountCode && { code: h.discountCode }),
        ...(dueCents > 0 && paidOnSheet.has(`${s.id}|${h.weekId}`) && { sheetSaysPaid: true }),
      });
    }
  }
  // On the tracker sheet, but nothing paid.
  for (const row of sheet.rows) {
    if (!row.emails.length || classifyPayment(row.payment) !== "none") continue;
    const s = studentFor(row.emails[0], row.studentName);
    for (const e of row.emails) if (!s.emails.includes(e)) s.emails.push(e);
    const at = Date.parse(row.timestamp);
    if (!s.signedUpAt && !Number.isNaN(at)) s.signedUpAt = new Date(at).toISOString();
    for (const weekId of row.weekIds) {
      if (s.weeks.has(weekId)) continue;
      const label = getCampWeekLabel(weekId);
      s.weeks.set(weekId, { weekId, label, location: getCampLocationName(weekId), season: seasonOf(weekId, label), paidCents: 0, dueCents: 0, signedUpAt: Number.isNaN(at) ? null : new Date(at).toISOString(), status: "form_only" });
    }
  }
  // How it says they paid on the week's own tab.
  for (const { tab, emails, studentName, weekIds } of sheet.rows) {
    const week = tab && students.get(idOf(emails[0], studentName))?.weeks.get(weekIds[0]);
    if (week) Object.assign(week, { onSheet: { status: tab.status, method: tab.method, ...(tab.movedTo && { movedTo: tab.movedTo, movedToId: tab.movedToId }) } });
  }
  return Array.from(students.values(), (s) => ({ ...s, weeks: Array.from(s.weeks.values()).sort((a, b) => a.weekId.localeCompare(b.weekId)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const HIDDEN_PLACES = LOCATIONS.filter((l) => !isShown(l.id)).map((l) => l.name);

/** Only one summer, at the locations camp runs now: its weeks, and when each student signed up for it. */
export function onlySummer<T extends Omit<AdminStudent, "account">>(students: T[], year: number | null): T[] {
  if (!year) return students;
  return students.flatMap((s) => {
    // No week given: go by when they signed up.
    if (!s.weeks.length) return Number(s.signedUpAt?.slice(0, 4) ?? year) === year ? [s] : [];
    const weeks = s.weeks.filter((w) => w.season === year && !HIDDEN_PLACES.includes(w.location));
    const signedUpAt = weeks.map((w) => w.signedUpAt).filter(Boolean).sort()[0] ?? null;
    return weeks.length ? [{ ...s, weeks, signedUpAt }] : [];
  });
}

export async function loadStudents(stripe: Stripe, db: SupabaseClient, fresh: boolean, year: number | null): Promise<AdminStudents> {
  const [{ data, at }, answers] = await Promise.all([loadEveryone(stripe, fresh), loadFormAnswers(db)]);
  const students = onlySummer(groupStudents(data), year).map((s): AdminStudent => {
    const match = s.emails.map((e) => answers.get(`${e}|${normalizeChildName(s.name)}`)).find(Boolean);
    if (!match) return { ...s, account: null };
    const season = year ?? Math.max(0, ...s.weeks.map((w) => w.season ?? 0));
    const names = formNames(season).filter((n) => !isOptional(n));
    const row = match.forms.find((f) => f.season === season);
    const health = healthOf(row);
    const questionnaireDone = Boolean(row?.questionnaire);
    return {
      ...s,
      account: {
        parentName: match.parent?.full_name ?? "", health, questionnaireDone,
        formsDone: names.length - formsLeft({ formsSeason: season, health, questionnaireDone }, names).length, formsAsked: names.length,
      },
    };
  });
  return { students, sheetLoaded: data.sheet.loaded, checkedAt: new Date(at).toISOString() };
}

export function adminLinks(): AdminLinks {
  const project = process.env.SUPABASE_URL?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  return {
    tools: [
      { title: "All your Google Forms", note: "Edit questions and read every answer", url: "https://docs.google.com/forms/u/0/" },
      { title: "Stripe", note: "Card payments and refunds", url: "https://dashboard.stripe.com/payments" },
      { title: "Brevo", note: "Emails the website sends", url: "https://app.brevo.com/transactional/email/logs" },
      ...(project ? [{ title: "Supabase", note: "Accounts and saved forms", url: `https://supabase.com/dashboard/project/${project}` }] : []),
      { title: "Railway", note: "Where the website runs", url: "https://railway.com/dashboard" },
    ],
  };
}

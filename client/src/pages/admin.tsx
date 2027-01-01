import { VisitorStats } from "@/components/VisitorStats";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowUpRight } from "lucide-react";
import {
  EDITABLE_PAGES, OWNER_EMAIL, pageName,
  type AdminLink, type AdminLinks, type AdminPerson, type AdminProblem, type AdminReminders, type AdminStudent, type AdminStudents, type AdminWeek, type ProblemKind, type SiteEditRow,
} from "@shared/admin";
import { locationsWithoutForm, SHOWN_LOCATIONS } from "@shared/site-settings";
import { FORM_TITLES, healthFacts } from "@shared/parent-forms";
import { inputClass, Load, plural, Row, useAdmin } from "@/components/admin/ui";
import { PromoCodes } from "@/components/admin/PromoCodes";
import { summers, useSettings } from "@/components/admin/settings";
import { Weeks } from "@/components/admin/Weeks";
import { FormLinks } from "@/components/admin/FormLinks";
import { useZelle, Zelle, zelleToDo } from "@/components/admin/Zelle";
import { FaqList, GalleryList, StaffList } from "@/components/admin/PageLists";
import { FormError } from "@/components/ui/field";
import { startEditing } from "@/lib/edit-mode";
import { queryClient } from "@/lib/queryClient";
import { api, ApiError, logOut, useSession } from "@/lib/session";

/** Each summer has its own page, so sign-ups and payments never mix. The rest is shared by every summer. */
const SUMMER_TABS = [["home", "Overview"], ["students", "Students"], ["zelle", "Zelle"], ["weeks", "Weeks & prices"], ["forms", "Forms"]] as const;
const SITE_TABS = [["codes", "Promo codes"], ["people", "Accounts"], ["problems", "Problems"], ["website", "Edit website"], ["access", "Admins & links"]] as const;
type SiteTab = (typeof SITE_TABS)[number][0];
type Tab = (typeof SUMMER_TABS)[number][0] | SiteTab;
const isSiteTab = (t: string): t is SiteTab => SITE_TABS.some(([id]) => id === t);

const useStudents = (year?: number) => useAdmin<AdminStudents>(year ? `students?year=${year}` : "students");
const useProblems = () => useAdmin<AdminProblem[]>("problems");
const usePeople = () => useAdmin<AdminPerson[]>("people");

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
function ago(iso: string) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} minutes ago`;
  if (minutes < 24 * 60) return `${plural(Math.round(minutes / 60), "hour")} ago`;
  if (minutes < 14 * 24 * 60) return `${plural(Math.round(minutes / 1440), "day")} ago`;
  return day(iso);
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="rounded-lg bg-mist px-5 py-2">
      {rows.filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => (
        <div key={k} className="gap-6 border-b border-line py-3 last:border-0 sm:flex">
          <dt className="shrink-0 font-bold sm:w-56">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
const Mail = ({ to }: { to: string }) => <a href={`mailto:${to}`} className="text-brand underline">{to}</a>;

// ---------------------------------------------------------------- Overview

function Reminders() {
  const { data } = useAdmin<AdminReminders>("reminders");
  if (!data) return null;
  const waiting = data.waiting ? `${plural(data.waiting, "parent is", "parents are")} due a reminder.` : "Nobody is due a reminder today.";
  return (
    <section className="mt-12 max-w-3xl">
      <h2 className="text-2xl font-black text-brand">Reminder emails</h2>
      <p className="mt-3">
        Parents with forms to fill in or money to pay get their first email 2 days after signing up, then one a month. In the last 2 weeks before camp it's once a week, then every day on the weekend before it starts. They go out in the evening and stop as soon as nothing is missing. The workshop's inbox gets a copy of each one, so replies show the whole conversation. If Brevo's daily limit runs out, the rest are emailed the next evening.
      </p>
      <p className="mt-2 font-bold">{data.problem ?? `${waiting} There's room to email ${plural(data.room ?? 0, "more parent", "more parents")} today.`}</p>
    </section>
  );
}

function Overview({ year, go }: { year: number; go: (tab: Tab) => void }) {
  const students = useStudents(year);
  const settings = useSettings();
  const problems = useProblems();
  const zelle = zelleToDo(useZelle(year).data);
  const all = students.data?.students;
  const owing = all?.filter((s) => s.weeks.some((w) => w.dueCents > 0));
  const unpaid = all?.filter((s) => s.weeks.length > 0 && s.weeks.every((w) => w.status === "form_only"));
  const disagree = all?.filter((s) => s.weeks.some((w) => w.sheetSaysPaid));
  const formsLeft = all?.filter((s) => s.account && s.account.formsDone < s.account.formsAsked && s.weeks.some((w) => w.status !== "form_only"));
  const open = problems.data?.filter((p) => !p.fixed);
  const due = owing?.reduce((sum, s) => sum + s.weeks.reduce((t, w) => t + w.dueCents, 0), 0);
  const show = (query: { error: Error | null }, value: string | number | undefined) => value ?? (query.error ? "?" : "…");

  const stats: [string | number, string, Tab][] = [
    [show(students, all?.length), "Students signed up", "students"],
    [show(students, all?.filter((s) => s.weeks.some((w) => w.status !== "form_only")).length), "Students who paid", "students"],
    [show(students, due === undefined ? undefined : dollars(due)), "Still owed", "students"],
    [show(problems, open?.length), "Website problems", "problems"],
  ];
  const camps = settings.data?.camps.value;
  const forms = settings.data?.forms.value;
  const unset = camps && forms && camps.year === year ? locationsWithoutForm(camps, forms) : [];
  const todo: [number | undefined, string, Tab][] = [
    [unset.length, `No registration form yet${SHOWN_LOCATIONS.length > 1 ? ` for ${unset.map((l) => l.name).join(" and ")}` : ""}`, "forms"],
    [forms && !forms[year]?.tracker ? 1 : 0, `No tracker sheet for ${year} yet, so families paying by Zelle or check won't show here`, "forms"],
    [open?.length, `${plural(open?.length ?? 0, "problem")} on the website to look at`, "problems"],
    [zelle.length, `${plural(zelle.length, "Zelle payment needs", "Zelle payments need")} your help`, "zelle"],
    [owing?.length, `${plural(owing?.length ?? 0, "student still owes", "students still owe")} money`, "students"],
    [disagree?.length, `${plural(disagree?.length ?? 0, "student")} marked FULL PAID on the tracker sheet, but Stripe only shows a deposit`, "students"],
    [unpaid?.length, `${plural(unpaid?.length ?? 0, "student")} filled in the form but ${unpaid?.length === 1 ? "hasn't" : "haven't"} paid`, "students"],
    [formsLeft?.length, `${plural(formsLeft?.length ?? 0, "student")} with camp forms left to do`, "students"],
  ];
  const failed = [students, problems].find((q) => q.error)?.error;
  const loading = [students, problems].some((q) => q.isLoading);

  return (
    <>
      <div className="grid grid-cols-2 border-y border-line lg:grid-cols-4">
        {stats.map(([value, label, tab]) => (
          <button key={label} type="button" onClick={() => go(tab)} className="py-6 pr-4 text-left lg:border-l lg:border-line lg:px-7 lg:first:border-l-0 lg:first:pl-0">
            <span className="block text-4xl font-black tabular-nums text-brand">{value}</span>
            <span className="link-draw">{label}</span>
          </button>
        ))}
      </div>
      {failed && <div className="mt-8"><FormError>{failed.message}</FormError></div>}

      <div className="mt-12">
        <section className="max-w-3xl">
          <h2 className="text-2xl font-black text-brand">To look at</h2>
          <ul className="mt-4 border-t border-line">
            {todo.filter(([n]) => n).map(([, text, tab]) => (
              <li key={text} className="border-b border-line">
                <button type="button" onClick={() => go(tab)} className="w-full py-4 text-left text-lg hover:text-brand">{text}</button>
              </li>
            ))}
            {!loading && !failed && todo.every(([n]) => !n) && <li className="py-4 text-lg">Nothing right now.</li>}
            {loading && <li role="status" className="py-4 text-lg">Checking Stripe and the tracker sheet…</li>}
          </ul>
        </section>
        {camps?.year === year && <Reminders />}
        <section className="mt-12 max-w-3xl">
          <h2 className="text-2xl font-black text-brand">Website visitors</h2>
          <div className="mt-3"><VisitorStats /></div>
        </section>
      </div>
    </>
  );
}

function Admins() {
  const { data: session } = useSession();
  const query = useAdmin<string[]>("admins");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async (body: { email: string; remove?: boolean }) => {
    setBusy(true);
    setError("");
    try {
      queryClient.setQueryData(["/api/admin/admins"], await api("POST", "/api/admin/admins", body));
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/people"] });
      setEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h2 className="text-2xl font-black text-brand">Who can use this page</h2>
      <p className="mt-2">Admins see everything here, including health forms, and can edit the website.</p>
      <Load query={query} what="admins">
        {(list) => (
          <>
            <ul className="mt-4 border-t border-line">
              {list.map((e) => (
                <li key={e} className="flex items-center justify-between gap-4 border-b border-line py-3">
                  <span className="min-w-0 break-words">{e}</span>
                  {e !== OWNER_EMAIL && e !== session?.user?.email && (
                    <button type="button" disabled={busy} onClick={() => window.confirm(`Remove ${e} from the admin page?`) && void send({ email: e, remove: true })} className="shrink-0 font-bold text-brand underline">Remove</button>
                  )}
                </li>
              ))}
            </ul>
            <form onSubmit={(e) => { e.preventDefault(); void send({ email }); }} className="mt-5 flex gap-3">
              <input type="email" required aria-label="Email of the new admin" placeholder="Their email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
              <button type="submit" disabled={busy} className="btn shrink-0 !px-5 !py-3">Add</button>
            </form>
            <p className="mt-2 text-base">They get in by signing in to the website with that email.</p>
            {error && <div className="mt-3"><FormError>{error}</FormError></div>}
          </>
        )}
      </Load>
    </section>
  );
}

// ---------------------------------------------------------------- Students

const PAYMENT: Record<AdminWeek["status"], string> = { paid: "Paid in full", deposit: "Deposit paid", form_only: "Not paid" };
const paymentText = (w: AdminWeek) => (w.status === "deposit" ? `${dollars(w.paidCents)} paid, ${dollars(w.dueCents)} due` : w.status === "paid" ? `Paid ${dollars(w.paidCents)}` : "Form filled in, not paid");

/** What the expenses sheet adds: a status the amounts don't show, how they paid, and any code. */
const SHEET_STATUS: Record<string, string> = { OVERDUE: "Overdue", "INVOICE SENT": "Invoice sent", "FINANCIAL AID": "Financial aid", "1/2 OFF": "1/2 off", CANCELLED: "Cancelled" };
const sheetText = (w: AdminWeek) => [
  SHEET_STATUS[w.onSheet?.status ?? ""], w.onSheet?.method && `Paid with ${w.onSheet.method}`, w.code && `Code ${w.code}`, w.onSheet?.movedTo && `On the ${w.onSheet.movedTo} tab of the expenses sheet`,
].filter(Boolean).join(". ");
const weekStatus = (s: AdminStudent, status: string) => s.weeks.some((w) => w.onSheet?.status === status);

/** Shows what the email would say first, so nobody is emailed by accident. */
function SendReminder({ s }: { s: AdminStudent }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setNote("");
    setError("");
    const ask = (really: boolean) => api<{ emails: { to: string; missing: string[] }[] }>("POST", "/api/admin/remind", { student: s.id, send: really });
    try {
      const { emails } = await ask(false);
      if (!window.confirm(`Email ${emails.map((e) => e.to).join(" and ")} now?\n\nStill missing:\n${Array.from(new Set(emails.flatMap((e) => e.missing))).join("\n")}`)) return;
      const sent = (await ask(true)).emails;
      setNote(`Reminder sent to ${sent.map((e) => e.to).join(" and ")}.`);
      void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/admin/students") });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send it. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button type="button" onClick={() => void send()} disabled={busy} className="btn !px-5 !py-3">{busy ? "One moment…" : s.reminders ? "Send another reminder" : "Send a reminder"}</button>
      <p role="status" className={note ? "mt-3 font-bold text-emerald-800" : ""}>{note}</p>
      {error && <div className="mt-3"><FormError>{error}</FormError></div>}
    </div>
  );
}

function StudentDetails({ s }: { s: AdminStudent }) {
  return (
    <div className="space-y-5">
      <Facts rows={[
        ...s.weeks.map((w): [string, React.ReactNode] => [`${w.location}, ${w.label}`, <>{paymentText(w)}{sheetText(w) && <span className="block">{sheetText(w)}</span>}{w.sheetSaysPaid && <span className="block font-bold">The tracker sheet says FULL PAID, but Stripe only has the deposit. Check which is right.</span>}</>]),
        ["Parent", s.account?.parentName],
        ["Email", <>{s.emails.map((e, i) => <span key={e}>{i > 0 && ", "}<Mail to={e} /></span>)}</>],
        ["Signed up", s.signedUpAt && day(s.signedUpAt)],
        ["Reminder emails", s.reminders ? `${s.reminders} sent${s.remindedAt ? `, last one ${day(s.remindedAt)}` : ""}` : "None sent yet"],
      ]} />
      <SendReminder s={s} />
      {s.account ? (
        <Facts rows={[
          [FORM_TITLES.health, s.account.health ? "Done" : "Not done yet"],
          [FORM_TITLES.questionnaire, s.account.questionnaireDone ? "Done. The answers are in Google Forms." : "Not done yet (optional)"],
          ...healthFacts(s.account.health),
        ]} />
      ) : (
        <p>This parent hasn't signed in to the website yet, so any camp forms they filled in are only in Google Forms.</p>
      )}
    </div>
  );
}

function Students({ year }: { year: number }) {
  const query = useStudents(year);
  const [search, setSearch] = useState("");
  const [week, setWeek] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      queryClient.setQueryData([`/api/admin/students?year=${year}`], await api("GET", `/api/admin/students?year=${year}&fresh=1`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't refresh. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const weeks = useMemo(() => {
    const found = new Map<string, string>();
    for (const s of query.data?.students ?? []) for (const w of s.weeks) found.set(w.weekId, `${w.location}: ${w.label}`);
    return Array.from(found).sort(([a], [b]) => a.localeCompare(b));
  }, [query.data]);
  const words = search.trim().toLowerCase();
  const rows = (query.data?.students ?? []).filter((s) =>
    (!words || [s.name, s.account?.parentName ?? "", ...s.emails].some((v) => v.toLowerCase().includes(words))) &&
    (!week && !status ? true : s.weeks.some((w) => (!week || w.weekId === week) && (!status || (status === "disagree" ? w.sheetSaysPaid : status === "OVERDUE" ? w.onSheet?.status === status : w.status === status)))));

  return (
    <Load query={query} what="students from Stripe and the tracker sheet">
      {(data) => (
        <>
          {!data.sheetLoaded && <p role="status" className="mb-6 rounded-lg bg-mist px-5 py-4">The tracker sheet couldn't be opened, so families who paid by Zelle or check may be missing.</p>}
          <div className="grid gap-4 sm:grid-cols-3">
            <label><span className="mb-1.5 block font-bold">Find someone</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or email" className={inputClass} /></label>
            <label><span className="mb-1.5 block font-bold">Week</span>
              <select value={week} onChange={(e) => setWeek(e.target.value)} className={inputClass}><option value="">All weeks</option>{weeks.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label><span className="mb-1.5 block font-bold">Payment</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}><option value="">Everyone</option>{Object.entries(PAYMENT).map(([id, label]) => <option key={id} value={id}>{label}</option>)}<option value="OVERDUE">Overdue</option><option value="disagree">Sheet and Stripe disagree</option></select></label>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b-2 border-brand pb-3">
            <p className="font-bold">{plural(rows.length, "student")}</p>
            <div className="flex flex-wrap gap-x-6 font-bold text-brand">
              <button type="button" onClick={() => void refresh()} disabled={busy} className="py-1 underline">{busy ? "Checking…" : `Checked ${ago(data.checkedAt)}. Check again`}</button>
              <a href={`/api/admin/students.csv?year=${year}`} className="py-1 underline">Download as a spreadsheet</a>
            </div>
          </div>
          {error && <div className="mt-4"><FormError>{error}</FormError></div>}
          <ul>
            {rows.map((s) => {
              const due = s.weeks.reduce((t, w) => t + w.dueCents, 0);
              const paid = s.weeks.some((w) => w.status !== "form_only");
              return (
                <Row key={s.id} title={s.name} sub={s.weeks.map((w) => `${w.location}, ${w.label.replace(/, 20\d\d$/, "")}`).join("; ") || "Week not listed"}
                  side={<><strong>{due ? `${dollars(due)} ${weekStatus(s, "OVERDUE") ? "overdue" : "due"}` : s.weeks.length > 0 && s.weeks.every((w) => w.onSheet?.status === "CANCELLED") ? "Cancelled" : paid ? "Paid in full" : weekStatus(s, "OVERDUE") ? "Not paid, overdue" : "Not paid"}</strong><br />{s.account ? s.account.formsAsked === 0 ? "No forms yet" : `${s.account.formsDone} of ${s.account.formsAsked} forms` : "No account yet"}{s.reminders ? <><br />{plural(s.reminders, "reminder")} sent</> : null}</>}>
                  <StudentDetails s={s} />
                </Row>
              );
            })}
          </ul>
          {!rows.length && <p className="py-6 text-lg">{data.students.length ? "No students match." : `Nobody has signed up for Summer ${year} yet.`}</p>}
        </>
      )}
    </Load>
  );
}

// ---------------------------------------------------------------- Accounts

function People() {
  const query = usePeople();
  const students = useStudents();
  const problems = useProblems();
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  return (
    <Load query={query} what="accounts">
      {(people) => {
        const rows = people.filter((p) => !words || `${p.name} ${p.email}`.toLowerCase().includes(words));
        return (
          <>
            <label className="block max-w-sm"><span className="mb-1.5 block font-bold">Find someone</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or email" className={inputClass} /></label>
            <p className="mt-6 border-b-2 border-brand pb-3 font-bold">{plural(rows.length, "account")}, most recent sign-in first</p>
            <ul>
              {rows.map((p) => {
                const theirs = students.data?.students.filter((s) => s.emails.includes(p.email.toLowerCase())) ?? [];
                const bugs = problems.data?.filter((b) => b.people.includes(p.email.toLowerCase())) ?? [];
                const openBugs = bugs.filter((b) => !b.fixed).length;
                return (
                  <Row key={p.id} title={p.name || p.email} sub={p.name ? p.email : p.isAdmin ? "Admin" : ""}
                    side={<>{p.lastSignInAt ? `Signed in ${ago(p.lastSignInAt)}` : "Never signed in"}{openBugs > 0 && <><br /><strong className="text-destructive">{plural(openBugs, "problem")}</strong></>}</>}>
                    <Facts rows={[
                      ["Email", <Mail to={p.email} />],
                      ["Students", students.data ? theirs.map((s) => s.name).join(", ") || "None on record" : "Loading…"],
                      ["Signs in with", p.signsInWith.join(" and ")],
                      ["Account made", day(p.joinedAt)],
                      ["Last signed in", p.lastSignInAt ? `${day(p.lastSignInAt)} (${ago(p.lastSignInAt)})` : "Never"],
                      ["Email confirmed", p.confirmed ? "Yes" : "No, so they can't sign in yet"],
                      ["Admin", p.isAdmin ? "Yes" : ""],
                      ["Problems they had", bugs.length ? <ul className="space-y-1">{bugs.map((b) => <li key={b.fingerprint}>{problemTitle(b)}, {ago(b.lastSeen)}{b.fixed && " (fixed)"}</li>)}</ul> : "None"],
                    ]} />
                  </Row>
                );
              })}
            </ul>
            {!rows.length && <p className="py-6 text-lg">No accounts match.</p>}
          </>
        );
      }}
    </Load>
  );
}

// ---------------------------------------------------------------- Admins and links

function LinkList({ title, links }: { title: string; links: AdminLink[] }) {
  return (
    <section>
      <h2 className="text-2xl font-black text-brand">{title}</h2>
      <ul className="mt-4 border-t border-line">
        {links.map((l) => (
          <li key={l.title} className="border-b border-line">
            <a href={l.url} target="_blank" rel="noopener noreferrer" className="group flex items-center justify-between gap-4 py-4">
              <span><span className="block text-lg font-bold text-brand">{l.title}</span>{l.note}</span>
              <ArrowUpRight size={22} aria-hidden className="shrink-0 text-brand transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
function Access() {
  return (
    <div className="grid gap-12 lg:grid-cols-2 lg:gap-20">
      <Admins />
      <Load query={useAdmin<AdminLinks>("links")} what="links">{(links) => <LinkList title="Useful links" links={links.tools} />}</Load>
    </div>
  );
}

// ---------------------------------------------------------------- Problems

const KIND: Record<ProblemKind, string> = {
  page: "Part of a page broke", connection: "The website couldn't be reached", server: "The website couldn't finish something",
  signin: "Someone couldn't sign in", payment: "A payment problem", form: "A form wasn't sent", email: "An email wasn't sent",
};
const PAGE_WORDS: [RegExp, string][] = [
  [/create-checkout/, "Opening checkout"], [/balance/, "Paying a balance"], [/api\/forms|questionnaire|health/, "Filling in a form"], [/api\/auth|login/, "Signing in"],
  [/api\/parent|dashboard/, "Parent dashboard"], [/api\/admin|\/admin/, "Admin page"], [/register|camp-registration/, "Registration page"],
];
const placeOf = (page: string) => PAGE_WORDS.find(([test]) => test.test(page))?.[1] ?? (page.startsWith("/") ? `${pageName(page)} page` : page);
const problemTitle = (p: AdminProblem) => KIND[p.kind] ?? "Something went wrong";

function Problems() {
  const query = useProblems();
  const [showFixed, setShowFixed] = useState(false);
  const [error, setError] = useState("");
  const mark = async (p: AdminProblem) => {
    setError("");
    try {
      await api("POST", `/api/admin/problems/${p.fingerprint}`, { fixed: !p.fixed });
      queryClient.setQueryData<AdminProblem[]>(["/api/admin/problems"], (old) => old?.map((o) => (o.fingerprint === p.fingerprint ? { ...o, fixed: !p.fixed } : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    }
  };
  return (
    <Load query={query} what="problems">
      {(all) => {
        const rows = all.filter((p) => p.fixed === showFixed);
        const fixed = all.filter((p) => p.fixed).length;
        return (
          <>
            <p className="max-w-2xl">When something breaks for a visitor, it's listed here by itself. If one you marked as fixed happens again, it comes back.</p>
            <div className="mt-6 flex flex-wrap justify-between gap-x-6 gap-y-2 border-b-2 border-brand pb-3">
              <p className="font-bold">{plural(rows.length, showFixed ? "fixed problem" : "open problem")}</p>
              {(fixed > 0 || showFixed) && <button type="button" onClick={() => setShowFixed(!showFixed)} className="font-bold text-brand underline">{showFixed ? "Show open ones" : `Show fixed (${fixed})`}</button>}
            </div>
            {error && <div className="mt-4"><FormError>{error}</FormError></div>}
            <ul>
              {rows.map((p) => (
                <Row key={p.fingerprint} title={problemTitle(p)} sub={<>{placeOf(p.page)}{p.isTest && " (while testing on your computer)"}</>}
                  side={<>{ago(p.lastSeen)}<br />{p.times === 1 ? "Happened once" : `Happened ${p.times} times`}</>}>
                  <Facts rows={[
                    ["What happened", p.message],
                    ["Who it happened to", p.people.length ? p.people.map((e, i) => <span key={e}>{i > 0 && ", "}<Mail to={e} /></span>) : "Someone who wasn't signed in"],
                    ["Using", p.browsers.join(", ")],
                    ["First seen", day(p.firstSeen)],
                    ["Details for whoever fixes it", <span className="block max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-sm">{[p.page, p.detail].filter(Boolean).join("\n")}</span>],
                  ]} />
                  <button type="button" onClick={() => void mark(p)} className="btn btn-line mt-5 !px-5 !py-3">{p.fixed ? "Reopen" : "Mark as fixed"}</button>
                </Row>
              ))}
            </ul>
            {!rows.length && <p className="py-6 text-lg">{showFixed ? "Nothing marked as fixed." : "Nothing has gone wrong."}</p>}
          </>
        );
      }}
    </Load>
  );
}

// ---------------------------------------------------------------- Edit website

const KIND_WORDS = { text: "Words", image: "Picture", link: "Link" };
function Website() {
  const [, navigate] = useLocation();
  const query = useAdmin<SiteEditRow[]>("edits");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const edit = (path: string) => { startEditing(); navigate(path); };
  const putBack = async (e: SiteEditRow) => {
    setBusy(true);
    setError("");
    try {
      await api("POST", "/api/admin/edits", { page: e.page, kind: e.kind, original: e.original, value: null });
      window.location.reload(); // so the bar and footer on this page update too
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
      setBusy(false);
    }
  };
  return (
    <>
      <p className="max-w-2xl text-lg">Choose a page. It opens as usual, and you click any words or picture to change them.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {EDITABLE_PAGES.map((p, i) => (
          <button key={p.path} type="button" onClick={() => edit(p.path)} className={`btn justify-between !px-6 !py-5 text-left ${i ? "btn-line" : ""}`}>{p.name}<ArrowUpRight size={20} aria-hidden /></button>
        ))}
      </div>
      <section className="mt-14">
        <h2 className="text-2xl font-black text-brand">Lists</h2>
        <p className="mt-2">Add, remove or reorder these here. Weeks, places and prices are on each summer's page.</p>
        <ul className="mt-4 border-t border-line">
          <Row title="Teachers and TAs" sub="The Teachers page, and the faces on the home page"><StaffList /></Row>
          <Row title="Gallery" sub="Photos and videos"><GalleryList /></Row>
          <Row title="Extra FAQ questions" sub="Shown after the ones already on the FAQ page"><FaqList /></Row>
        </ul>
      </section>
      <section className="mt-14">
        <h2 className="text-2xl font-black text-brand">What's been changed</h2>
        {error && <div className="mt-4"><FormError>{error}</FormError></div>}
        <Load query={query} what="changes">
          {(rows) => rows.length === 0 ? <p className="mt-3 text-lg">Nothing yet.</p> : (
            <ul className="mt-4 border-t border-line">
              {rows.map((e) => (
                <li key={`${e.page}|${e.kind}|${e.original}`} className="flex flex-col gap-4 border-b border-line py-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-bold text-brand">{pageName(e.page)}: {KIND_WORDS[e.kind].toLowerCase()}</p>
                    {e.kind === "image" ? <img src={e.value} alt="The new picture" className="mt-2 h-24 rounded-lg object-cover" /> : (
                      <><p className="mt-1 line-clamp-3 break-words">{e.value}</p><p className="mt-1 line-clamp-2 break-words text-ink/70">Before: {e.original}</p></>
                    )}
                    <p className="mt-1 text-base text-ink/70">{e.updatedBy}, {ago(e.updatedAt)}</p>
                  </div>
                  <button type="button" disabled={busy} onClick={() => void putBack(e)} className="shrink-0 self-start font-bold text-brand underline">Put back the original</button>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- Page

export default function Admin() {
  const { data: session, isLoading } = useSession();
  const query = useSettings();
  const [asked, setAsked] = useState(() => {
    const url = new URLSearchParams(window.location.search);
    const tab = url.get("tab") ?? "home";
    return { tab: [...SUMMER_TABS, ...SITE_TABS].find(([id]) => id === tab)?.[0] ?? ("home" as Tab), year: Number(url.get("year")) || null };
  });
  const check = useProblems(); // also tells us if the session has ended
  const signedOut = check.error instanceof ApiError && check.error.status === 401;
  const away = signedOut || (!isLoading && !session?.user) ? "/login?next=/admin" : session?.user && !session.user.isAdmin ? "/dashboard" : null;
  useEffect(() => { if (away) window.location.replace(away); }, [away]);

  const { tab } = asked;
  const camps = query.data?.camps.value;
  const years = camps ? summers(camps, query.data!.forms.value) : [];
  const year = asked.year && years.includes(asked.year) ? asked.year : camps?.year ?? years[0];
  const site = isSiteTab(tab);
  const open = (t: Tab, y = year) => {
    setAsked({ tab: t, year: y });
    window.history.replaceState({}, "", isSiteTab(t) ? `/admin?tab=${t}` : `/admin?year=${y}${t === "home" ? "" : `&tab=${t}`}`);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const go = (t: Tab) => open(t);
  if (isLoading || away) return <p role="status" className="wrap min-h-[70vh] py-16 text-lg">Loading…</p>;
  const problems = check.data?.filter((p) => !p.fixed).length ?? 0;

  return (
    <div className="wrap min-h-[70vh] pb-16 pt-6 lg:pb-24">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-1">
        <p className="min-w-0 break-words">{session!.user!.email}</p>
        <div className="flex gap-6 font-bold text-brand">
          <Link href="/dashboard?view=parent" className="py-2">Parent view</Link>
          <button type="button" onClick={() => void logOut()} className="py-2">Sign out</button>
        </div>
      </div>
      {session!.preview && <p className="mt-4 rounded-lg bg-mist px-5 py-4">Preview with sample data. Changes here disappear when it restarts.</p>}
      <nav aria-label="Summer" className="-mx-6 mt-8 flex gap-3 overflow-x-auto px-6 lg:mx-0 lg:px-0">
        {[...years.map((y) => ({ key: String(y), name: `Summer ${y}`, on: !site && y === year, open: () => open(site ? "home" : tab, y) })), { key: "site", name: "Website", on: site, open: () => open("codes") }].map((b) => (
          <button key={b.key} type="button" aria-current={b.on ? "page" : undefined} onClick={b.open}
            className={`shrink-0 whitespace-nowrap rounded-lg border-2 border-brand px-5 py-2.5 font-black ${b.on ? "bg-brand text-white" : "text-brand hover:bg-mist"}`}>
            {b.name}{b.key === "site" && problems > 0 && <span className="ml-2 rounded-full bg-destructive px-2 py-0.5 text-sm text-white">{problems}</span>}
          </button>
        ))}
      </nav>
      <h1 className="display mt-8 text-4xl text-brand sm:text-5xl">{site ? "Website" : `Summer ${year ?? ""}`}</h1>
      <div role="tablist" aria-label="Admin sections" className="-mx-6 mt-6 flex gap-7 overflow-x-auto border-b border-line px-6 lg:mx-0 lg:px-0">
        {(site ? SITE_TABS : SUMMER_TABS).map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="admin-panel" onClick={() => go(id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-4 pb-3 pt-1 font-bold ${tab === id ? "border-brand text-brand" : "border-transparent hover:text-brand"}`}>
            {label}{id === "problems" && problems > 0 && <span className="ml-2 rounded-full bg-destructive px-2 py-0.5 text-sm text-white">{problems}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="admin-panel" aria-labelledby={`tab-${tab}`} className="pt-8 lg:pt-10">
        {!site && !year && <Load query={query} what="summers">{() => null}</Load>}
        {/* The key starts each summer's page fresh, so a search or half-filled form can't carry over. */}
        {!site && year && (
          <Fragment key={year}>
            {tab === "home" && <Overview year={year} go={go} />}
            {tab === "students" && <Students year={year} />}
            {tab === "zelle" && <Zelle year={year} />}
            {tab === "weeks" && <Weeks year={year} onForms={() => go("forms")} />}
            {tab === "forms" && <FormLinks year={year} />}
          </Fragment>
        )}
        {tab === "codes" && <PromoCodes />}
        {tab === "people" && <People />}
        {tab === "problems" && <Problems />}
        {tab === "website" && <Website />}
        {tab === "access" && <Access />}
      </div>
    </div>
  );
}

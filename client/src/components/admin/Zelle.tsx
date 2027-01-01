import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { OWNER_EMAIL, type AdminStudent, type AdminStudents, type AdminZelle, type ZellePart, type ZellePayment } from "@shared/admin";
import { FormError } from "@/components/ui/field";
import { queryClient } from "@/lib/queryClient";
import { api } from "@/lib/session";
import { inputClass, Load, plural, useAdmin } from "./ui";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const short = (label: string) => label.replace(/, 20\d\d$/, "");
export const useZelle = (year: number) => useAdmin<AdminZelle>(`zelle?year=${year}`);
/** Payments that need somebody to look at them. */
export const zelleToDo = (data?: AdminZelle) => data?.payments.filter((p) => p.status === "new" && !p.already && !p.soon) ?? [];

function refresh() {
  for (const what of ["zelle", "students"]) void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`/api/admin/${what}`) });
}
async function save(body: object): Promise<string> {
  try {
    await api("POST", "/api/admin/zelle", body);
    refresh();
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : "Couldn't save. Please try again.";
  }
}

type Line = { student: string; weekId: string; dollars: string; full: boolean };

function Payment({ p, students, prices }: { p: ZellePayment; students: AdminStudent[]; prices: Record<string, number> }) {
  const toLine = (x: ZellePart): Line => ({ student: x.student, weekId: x.weekId, dollars: String(x.cents / 100), full: x.full });
  const empty: Line = { student: "", weekId: "", dollars: String(p.cents / 100), full: false };
  const [lines, setLines] = useState<Line[]>(p.parts.length ? p.parts.map(toLine) : [empty]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Whether this much settles the week, when it's known. */
  const settles = (studentId: string, weekId: string, cents: number) => {
    const w = students.find((s) => s.id === studentId)?.weeks.find((x) => x.weekId === weekId);
    return w ? cents >= (w.status === "form_only" ? prices[weekId] ?? 0 : w.dueCents) : false;
  };
  const change = (i: number, patch: Partial<Line>) => setLines(lines.map((l, n) => {
    if (n !== i) return l;
    const next = { ...l, ...patch };
    if (patch.student !== undefined) {
      const weeks = students.find((s) => s.id === patch.student)?.weeks ?? [];
      next.weekId = (weeks.find((w) => w.status !== "paid") ?? weeks[0])?.weekId ?? "";
    }
    if (patch.full === undefined) next.full = settles(next.student, next.weekId, Math.round(Number(next.dollars) * 100));
    return next;
  }));
  const act = async (body: object) => {
    setBusy(true);
    setError("");
    setError(await save({ id: p.id, ...body }));
    setBusy(false);
  };
  const confirm = () => {
    if (p.already && !window.confirm("The sheet already has a Zelle payment for that week. Add this one too?")) return;
    if (p.unsure && !window.confirm("Did you look at the week's tab? Add it only if this payment isn't there yet.")) return;
    void act({ parts: lines.map(({ dollars: d, ...l }) => ({ ...l, cents: Math.round(Number(d) * 100) })) });
  };

  const choosing = editing || !p.parts.length;
  const ready = lines.every((l) => l.student && l.weekId && Number(l.dollars) > 0);
  const link = "py-2 font-bold text-brand underline";
  const answer = (l: Line) => {
    const s = students.find((x) => x.id === l.student);
    return `${s?.name ?? ""}, ${short(s?.weeks.find((w) => w.weekId === l.weekId)?.label ?? "")}${lines.length > 1 ? ` (${dollars(Number(l.dollars) * 100)})` : ""}`;
  };
  return (
    <li className="rounded-lg border border-line p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6">
        <h3 className="text-xl font-black text-brand">{p.payer} sent {dollars(p.cents)}</h3>
        <p className="text-ink/75">{when(p.sentAt)}</p>
      </div>
      {p.note && <p className="break-words">Their note: “{p.note}”</p>}
      <p className="mt-3 rounded-lg bg-mist px-4 py-3">{p.unsure ? "Google didn't say whether this was saved. Look for it on the week's tab first." : p.already ? "That week already has a Zelle payment on your sheet, so this is probably the same one." : p.why}</p>

      {!choosing && <p className="mt-4 text-lg">{p.already ? "Is this a new payment for" : "Is this for"} <strong>{lines.map(answer).join(" and ")}</strong>?</p>}
      {choosing && (
        <div className="mt-4 space-y-3">
          {lines.map((l, i) => {
            const weeks = students.find((s) => s.id === l.student)?.weeks ?? [];
            return (
              <div key={i} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label><span className="mb-1 block font-bold">Who is this for?</span>
                  <select value={l.student} onChange={(e) => change(i, { student: e.target.value })} className={inputClass}><option value="">Choose a student</option>{students.filter((s) => s.weeks.length).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
                {/* Only once there's somebody to ask about. */}
                {l.student && <>
                  <label><span className="mb-1 block font-bold">Which week?</span>
                    <select value={l.weekId} onChange={(e) => change(i, { weekId: e.target.value })} className={inputClass}>{weeks.map((w) => <option key={w.weekId} value={w.weekId}>{short(w.label)}</option>)}</select></label>
                  {lines.length > 1 && <label><span className="mb-1 block font-bold">How much of it?</span><input inputMode="decimal" value={l.dollars} onChange={(e) => change(i, { dollars: e.target.value })} className={inputClass} /></label>}
                  <label><span className="mb-1 block font-bold">Is that week all paid now?</span>
                    <select value={l.full ? "full" : "deposit"} onChange={(e) => change(i, { full: e.target.value === "full" })} className={inputClass}><option value="full">Yes, paid in full</option><option value="deposit">No, just a deposit</option></select></label>
                </>}
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        {(!choosing || lines[0].student) && <button type="button" disabled={busy || !ready} onClick={confirm} className="btn !px-5 !py-3">{busy ? "Saving…" : choosing ? "Add it to the sheet" : "Yes, add it"}</button>}
        {!choosing && !p.already && <button type="button" onClick={() => setEditing(true)} className={link}>No, it's for someone else</button>}
        {choosing && lines[0].student && lines.length < 8 && <button type="button" onClick={() => setLines([...lines, { ...empty, dollars: "" }])} className={link}>It's for two weeks or students</button>}
        {choosing && lines.length > 1 && <button type="button" onClick={() => setLines(lines.slice(0, -1))} className={link}>Remove the last one</button>}
        <button type="button" disabled={busy} onClick={() => void act({ ignore: true })} className={link}>{p.already ? "No, it's the same one" : "It's not for camp"}</button>
        <a href={`https://mail.google.com/mail/?authuser=${OWNER_EMAIL}#all/${p.id}`} target="_blank" rel="noopener noreferrer" className={`${link} inline-flex items-center gap-0.5`}>See the email<ArrowUpRight size={16} aria-hidden /></a>
      </div>
      {error && <div className="mt-3"><FormError>{error}</FormError></div>}
    </li>
  );
}

/** Finished with: on the sheet, or set aside. */
function Done({ p, students }: { p: ZellePayment; students: AdminStudent[] }) {
  const [error, setError] = useState("");
  const label = (x: ZellePart) => `${x.name}, ${short(students.find((s) => s.id === x.student)?.weeks.find((w) => w.weekId === x.weekId)?.label ?? "")}`;
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-6 border-b border-line py-3">
      <span className="min-w-0"><strong>{dollars(p.cents)}</strong> from {p.payer}{p.status === "confirmed" && <> for {p.parts.map(label).join(" and ")}</>}
        <span className="block text-base text-ink/75">{p.status === "confirmed" ? `Put on the sheet by ${p.by}` : `Set aside by ${p.by}`}</span>
        {error && <FormError>{error}</FormError>}</span>
      <span>{when(p.sentAt)}{p.status === "ignored" && <button type="button" onClick={() => void save({ id: p.id, ignore: false }).then(setError)} className="ml-4 font-bold text-brand underline">Put it back</button>}</span>
    </li>
  );
}

function Setup({ data }: { data: AdminZelle }) {
  const [address, setAddress] = useState(data.to?.address ?? OWNER_EMAIL);
  const [name, setName] = useState(data.to?.name ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNote("");
    setError("");
    try {
      await api("POST", "/api/admin/zelle/to", { address, name });
      setNote(address.trim() ? "Saved. Parents can pay with Zelle now." : "Saved. The Zelle buttons are hidden.");
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["/api/zelle"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(data.script!.replace("__SITE__", window.location.origin));
    setCopied(true);
  };
  const late = data.heardAt && Date.now() - Date.parse(data.heardAt) > 60 * 60_000;
  return (
    <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
      <section>
        <h2 className="text-2xl font-black text-brand">Where parents send it</h2>
        <p className="mt-2">{data.to ? "Parents can pay with Zelle now. To turn it off, empty the first box and save." : "Zelle is turned off. Press Save to turn it on."}</p>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <label className="block"><span className="mb-1.5 block font-bold">Your Zelle email or phone number</span><input value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} /></label>
          <label className="block"><span className="mb-1.5 block font-bold">Name parents will see in Zelle</span><input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} /></label>
          <button type="submit" className="btn !px-5 !py-3">Save</button>
          <p role="status" className="font-bold text-emerald-800">{note}</p>
          {error && <FormError>{error}</FormError>}
        </form>
      </section>
      <section>
        <h2 className="text-2xl font-black text-brand">Reading the bank's emails</h2>
        <p role="status" className="mt-2 font-bold">{late ? `The script hasn't checked in since ${new Date(data.heardAt!).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Run "start" in it again.` : data.heardAt ? "Working. It checks every few seconds while a parent is paying, and every 5 minutes the rest of the time." : data.payments.length ? "Waiting for the next check, in a few minutes." : "Not set up yet."}</p>
        {data.script ? (
          <ol className="mt-4 list-decimal space-y-2 pl-6">
            <li><button type="button" onClick={() => void copy()} className="font-bold text-brand underline">{copied ? "Copied" : "Copy the script"}</button></li>
            <li>Open <a href={`https://script.google.com/home/projects/create?authuser=${OWNER_EMAIL}`} target="_blank" rel="noopener noreferrer" className="font-bold text-brand underline">a new Google script</a> as {OWNER_EMAIL}.</li>
            <li>Delete what's there, paste, and press the save icon.</li>
            <li>Press Run. Google asks for permission: choose the workshop's account, then Advanced, then "Go to Untitled project", then Allow.</li>
          </ol>
        ) : <p className="mt-3">The script is on the live website's admin page.</p>}
        <p className="mt-4 text-ink/75">The script only reads Bank of America's "sent you" emails, and never sends or deletes anything. Google's warning appears because you made the script yourself. Keep the script private.</p>
      </section>
    </div>
  );
}

export function Zelle({ year }: { year: number }) {
  const query = useZelle(year);
  const people = useAdmin<AdminStudents>(`students?year=${year}`);
  return (
    <Load query={query} what="Zelle payments">
      {(data) => {
        const students = people.data?.students ?? [];
        const todo = zelleToDo(data);
        const soon = data.payments.filter((p) => p.status === "new" && p.soon && !p.already);
        const already = data.payments.filter((p) => p.status === "new" && p.already);
        const done = data.payments.filter((p) => p.status !== "new");
        const row = (p: ZellePayment) => <Payment key={`${p.id}|${p.parts.map((x) => x.student + x.weekId).join()}`} p={p} students={students} prices={data.prices} />;
        return (
          <div className="space-y-12">
            {(data.payments.length > 0 || data.heardAt) && (
              <section>
                <h2 className="text-2xl font-black text-brand">{todo.length ? "We need your help with these" : "Nothing for you to do"}</h2>
                <p className="mt-2 max-w-3xl">{todo.length ? "Most Zelle payments go on your sheet by themselves. For these, the website couldn't be sure." : "Zelle payments are going on your sheet by themselves."}</p>
                {soon.length > 0 && <p role="status" className="mt-2">Being added now: {soon.map((p) => `${p.payer}, ${dollars(p.cents)}`).join("; ")}.</p>}
                {todo.length > 0 && <ul className="mt-5 space-y-4">{todo.map(row)}</ul>}
              </section>
            )}
            {data.waiting.length > 0 && (
              <section>
                <h2 className="text-2xl font-black text-brand">Families who still have to pay</h2>
                <p className="mt-2">They pressed "Pay with Zelle". When the money comes in, they'll be taken off this list and added to the expenses sheet.</p>
                <ul className="mt-4 border-t border-line">
                  {data.waiting.map((w) => (
                    <li key={w.id} className="flex flex-wrap justify-between gap-x-6 border-b border-line py-3">
                      <span className="min-w-0 break-words"><strong>{w.name}</strong>, {w.weeks}<span className="block text-base text-ink/75">{w.email}, note {w.code}</span></span>
                      <span className="sm:text-right"><strong>{dollars(w.cents)}</strong><span className="block text-base text-ink/75">since {when(w.at)}</span></span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {already.length > 0 && (
              <details>
                <summary className="cursor-pointer text-lg font-bold text-brand">{plural(already.length, "payment")} probably on the sheet already</summary>
                <ul className="mt-4 space-y-4">{already.map(row)}</ul>
              </details>
            )}
            {done.length > 0 && (
              <details open={done.length <= 8}>
                <summary className="cursor-pointer text-lg font-bold text-brand">Already handled ({done.length})</summary>
                <p className="mt-2">To undo one that's on the sheet, change that student's row on the week's tab.</p>
                <ul className="mt-4 border-t border-line">{done.map((p) => <Done key={p.id} p={p} students={students} />)}</ul>
              </details>
            )}
            <Setup data={data} />
          </div>
        );
      }}
    </Load>
  );
}

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { AdminExpenses } from "@shared/admin";
import { isShown, SHOWN_LOCATIONS, LOCATIONS, MAX_EXTRA_FORMS, NO_LINKS, type ExtraForm, type FormsSetting, type SummerLinks } from "@shared/site-settings";
import { FormError } from "@/components/ui/field";
import { api } from "@/lib/session";
import { useSave, useSettings } from "./settings";
import { queryClient } from "@/lib/queryClient";
import { inputClass, Load, useAdmin } from "./ui";

const FORMS: { key: Exclude<keyof SummerLinks, "extra">; title: string; note: string; optional?: boolean }[] = [
  { key: "lexington", title: SHOWN_LOCATIONS.length > 1 ? "Lexington registration" : "Registration form", note: "Step 2 of signing up" },
  { key: "newton-wellesley", title: "Newton registration", note: "Step 2 of signing up" },
  { key: "wayland", title: "Wayland registration", note: "Step 2 of signing up" },
  { key: "health", title: "Health and emergency form", note: "Parents fill this in after paying" },
  { key: "questionnaire", title: "Student questionnaire", note: "Students can fill this in after paying. Families see it as optional, and reminder emails leave it out", optional: true },
  { key: "tracker", title: "Tracker sheet", note: "Every sign-up, a tab for each week, and your expenses" },
];
const plain = (url: string) => url.replace(/\?embedded=true$/, "").replace(/\/export\?format=csv&gid=(\d+)$/, "/edit#gid=$1");
const checkLink = (url: string, form: string) => api<{ problem: string | null }>("POST", "/api/admin/check-form", { url, form }).then((r) => r.problem);
/** The other summer already using this link, if any. */
const otherSummer = (all: FormsSetting, year: number, link: string) =>
  Object.entries(all).find(([y, { extra, ...links }]) => Number(y) !== year && link && [...Object.values(links), ...extra.map((f) => f.url)].some((u) => u && plain(u) === plain(link)))?.[0];
const mixes = (what: string, summer: string) => `This is the same ${what} as Summer ${summer}, so the two summers would mix. In Google, make a copy and use that one.`;

/** Asks once more, so a stray click doesn't take a form away from families. */
function Remove({ title, busy, onRemove }: { title: string; busy: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className="py-1 underline">Remove</button>;
  return (
    <div role="group" aria-label={`Remove ${title}`} className="mt-2 w-full rounded-lg bg-mist px-4 py-3 font-normal text-ink">
      <p>Families won't be asked for this form any more. Answers they already sent stay in Google Forms.</p>
      <div className="mt-2 flex gap-5 font-bold text-brand">
        <button type="button" autoFocus onClick={onRemove} disabled={busy} className="py-1 underline">{busy ? "Removing…" : "Yes, remove it"}</button>
        <button type="button" onClick={() => setAsking(false)} className="py-1 underline">Keep it</button>
      </div>
    </div>
  );
}

function FormRow({ form, year, all }: { form: (typeof FORMS)[number]; year: number; all: FormsSetting }) {
  const mine = all[year] ?? NO_LINKS;
  const { save, busy, error, setError } = useSave("forms");
  const [draft, setDraft] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const url = plain(mine[form.key]);
  const isSheet = form.key === "tracker";

  const check = (link: string) => checkLink(link, form.key);
  const test = async () => {
    setChecking(true);
    setMessage("");
    try {
      setMessage((await check(url)) ?? (isSheet ? "The website can read this sheet." : "This form works with the website."));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't check. Please try again.");
    } finally {
      setChecking(false);
    }
  };
  const submit = async (anyway: boolean) => {
    const link = draft!.trim();
    setError("");
    if (!link) return setError("Paste a link first.");
    const other = otherSummer(all, year, link);
    if (other && !anyway) return setProblem(mixes(isSheet ? "sheet" : "form", other));
    if (!anyway) {
      setChecking(true);
      try {
        const found = await check(link);
        setProblem(found);
        if (found) return;
      } catch (err) {
        return setError(err instanceof Error ? err.message : "Couldn't check that form. Please try again.");
      } finally {
        setChecking(false);
      }
    }
    if (await save({ ...all, [year]: { ...mine, [form.key]: link } })) { setDraft(null); setProblem(null); setMessage("Saved. The website uses it now."); }
  };
  const remove = async () => {
    if (await save({ ...all, [year]: { ...mine, [form.key]: "" } })) setMessage("Removed. Families don't see it any more.");
  };

  return (
    <li className="border-b border-line py-4">
      <div className="flex items-start justify-between gap-4">
        <span className="min-w-0"><span className="block text-lg font-bold text-brand">{form.title}</span>{form.note}{!url && <strong className="block">{form.optional ? "Not used" : "No link yet"}</strong>}</span>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 font-bold text-brand underline">Open<ArrowUpRight size={18} aria-hidden /></a>}
      </div>
      {draft === null ? (
        <div className="mt-1 flex flex-wrap gap-x-5 font-bold text-brand">
          <button type="button" onClick={() => { setDraft(url); setMessage(""); setProblem(null); setError(""); }} className="py-1 underline">{url ? "Change link" : "Add link"}</button>
          {url && <button type="button" onClick={() => void test()} disabled={checking} className="py-1 underline">{checking ? "Checking…" : "Check it works"}</button>}
          {url && form.optional && <Remove title={form.title} busy={busy} onRemove={() => void remove()} />}
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(false); }} className="mt-3">
          <input aria-label={`Link for ${form.title}`} value={draft} autoFocus onChange={(e) => { setDraft(e.target.value); setProblem(null); }} placeholder={isSheet ? "https://docs.google.com/spreadsheets/…" : "https://forms.gle/…"} className={inputClass} />
          <p className="mt-1">{isSheet ? 'Open the right tab of the sheet and copy its address. The website tells you if it needs to be shared first.' : `In Google Forms, press Send, then the link icon, and copy that.`}</p>
          {problem && <p role="alert" className="mt-3 rounded-lg bg-mist px-4 py-3">{problem} <button type="button" onClick={() => void submit(true)} className="font-bold text-brand underline">Use it anyway</button></p>}
          {error && <div className="mt-3"><FormError>{error}</FormError></div>}
          <div className="mt-4 flex gap-3">
            <button type="submit" disabled={busy || checking} className="btn !px-5 !py-3">{checking ? "Checking…" : busy ? "Saving…" : "Save"}</button>
            <button type="button" onClick={() => setDraft(null)} className="btn btn-line !px-5 !py-3">Cancel</button>
          </div>
        </form>
      )}
      {draft === null && error && <div className="mt-3"><FormError>{error}</FormError></div>}
      <p role="status" className={message ? "mt-2" : ""}>{message}</p>
    </li>
  );
}

const newId = () => `x-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => (n % 36).toString(36)).join("")}`;

/** The name, link and "must do" box for a form camp adds. */
function ExtraEditor({ form, year, all, onDone }: { form: ExtraForm; year: number; all: FormsSetting; onDone: (saved: boolean) => void }) {
  const mine = all[year] ?? NO_LINKS;
  const { save, busy, error, setError } = useSave("forms");
  const [draft, setDraft] = useState({ ...form, url: plain(form.url) });
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (anyway: boolean) => {
    const next: ExtraForm = { ...draft, title: draft.title.trim(), url: draft.url.trim() };
    setError("");
    if (!next.title) return setError("Give the form a name.");
    if (!next.url) return setError("Paste a link first.");
    const { extra, ...links } = mine;
    if ([...Object.values(links), ...extra.filter((f) => f.id !== next.id).map((f) => f.url)].some((u) => u && plain(u) === plain(next.url))) return setError("This summer already uses that form.");
    if (!anyway && next.url !== plain(form.url)) {
      const other = otherSummer(all, year, next.url);
      if (other) return setProblem(mixes("form", other));
      setChecking(true);
      try {
        const found = await checkLink(next.url, "extra");
        setProblem(found);
        if (found) return;
      } catch (err) {
        return setError(err instanceof Error ? err.message : "Couldn't check that form. Please try again.");
      } finally {
        setChecking(false);
      }
    }
    const list = extra.some((f) => f.id === next.id) ? extra.map((f) => (f.id === next.id ? next : f)) : [...extra, next];
    if (await save({ ...all, [year]: { ...mine, extra: list } })) onDone(true);
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(false); }} className="mt-3 space-y-4">
      <label className="block"><span className="mb-1 block font-bold">Name families see</span>
        <input value={draft.title} autoFocus maxLength={80} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Pickup permission form" className={inputClass} />
      </label>
      <label className="block"><span className="mb-1 block font-bold">Google Form link</span>
        <input value={draft.url} onChange={(e) => { setDraft({ ...draft, url: e.target.value }); setProblem(null); }} placeholder="https://forms.gle/…" className={inputClass} />
        <span className="mt-1 block">In Google Forms, press Send, then the link icon, and copy that.</span>
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-brand" />
        <span><strong>Everyone has to fill this in.</strong> Reminder emails ask for it until it's done. Untick it to make the form optional.</span>
      </label>
      {problem && <p role="alert" className="rounded-lg bg-mist px-4 py-3">{problem} <button type="button" onClick={() => void submit(true)} className="font-bold text-brand underline">Use it anyway</button></p>}
      {error && <FormError>{error}</FormError>}
      <div className="flex gap-3">
        <button type="submit" disabled={busy || checking} className="btn !px-5 !py-3">{checking ? "Checking…" : busy ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => onDone(false)} className="btn btn-line !px-5 !py-3">Cancel</button>
      </div>
    </form>
  );
}

function ExtraRow({ form, year, all }: { form: ExtraForm; year: number; all: FormsSetting }) {
  const mine = all[year] ?? NO_LINKS;
  const { save, busy, error } = useSave("forms");
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const test = async () => {
    setChecking(true);
    setMessage("");
    try {
      setMessage((await checkLink(form.url, "extra")) ?? "This form works with the website.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't check. Please try again.");
    } finally {
      setChecking(false);
    }
  };
  return (
    <li className="border-b border-line py-4">
      <div className="flex items-start justify-between gap-4">
        <span className="min-w-0"><span className="block break-words text-lg font-bold text-brand">{form.title}</span>{form.required ? "Everyone fills this in after paying" : "Optional, after paying"}</span>
        <a href={plain(form.url)} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 font-bold text-brand underline">Open<ArrowUpRight size={18} aria-hidden /></a>
      </div>
      {editing ? <ExtraEditor form={form} year={year} all={all} onDone={(saved) => { setEditing(false); setMessage(saved ? "Saved. The website uses it now." : ""); }} /> : (
        <div className="mt-1 flex flex-wrap gap-x-5 font-bold text-brand">
          <button type="button" onClick={() => { setEditing(true); setMessage(""); }} className="py-1 underline">Change</button>
          <button type="button" onClick={() => void test()} disabled={checking} className="py-1 underline">{checking ? "Checking…" : "Check it works"}</button>
          <Remove title={form.title} busy={busy} onRemove={() => void save({ ...all, [year]: { ...mine, extra: mine.extra.filter((f) => f.id !== form.id) } })} />
        </div>
      )}
      {error && <div className="mt-3"><FormError>{error}</FormError></div>}
      <p role="status" className={message ? "mt-2" : ""}>{message}</p>
    </li>
  );
}

function AddForm({ year, all }: { year: number; all: FormsSetting }) {
  const [adding, setAdding] = useState<ExtraForm | null>(null);
  const [message, setMessage] = useState("");
  if ((all[year]?.extra.length ?? 0) >= MAX_EXTRA_FORMS) return null;
  return (
    <li className="border-b border-line py-5">
      {adding ? (
        <>
          <h3 className="text-lg font-bold text-brand">Add a form</h3>
          <ExtraEditor form={adding} year={year} all={all} onDone={(saved) => { setAdding(null); setMessage(saved ? "Added. Families see it on their account page now." : ""); }} />
        </>
      ) : (
        <>
          <button type="button" onClick={() => { setAdding({ id: newId(), title: "", url: "", required: true }); setMessage(""); }} className="btn btn-line !px-5 !py-3">Add a form</button>
          <p className="mt-2">Families fill it in on their account page after they sign up.</p>
        </>
      )}
      <p role="status" className={message ? "mt-2 font-bold" : ""}>{message}</p>
    </li>
  );
}

function ExpensesSheet({ year }: { year: number }) {
  const path = `expenses?year=${year}`;
  const { data } = useAdmin<AdminExpenses>(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!data) return null;
  const update = async () => {
    setBusy(true);
    setError("");
    try {
      queryClient.setQueryData([`/api/admin/${path}`], await api<AdminExpenses>("POST", `/api/admin/${path}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const state = !data.on
    ? data.account ? "This only runs on the live website." : "This isn't set up yet. It needs the Google key in Railway (GOOGLE_SERVICE_ACCOUNT_KEY)."
    : !data.hasSheet ? `Add the Summer ${year} tracker sheet above, and it starts by itself.`
    : data.problem ?? (data.at ? `Up to date. Last checked ${new Date(data.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : "It hasn't run yet. It starts within a minute of the website starting.");
  return (
    <section className="mt-12">
      <h2 className="text-2xl font-black text-brand">Expenses sheet</h2>
      <p className="mt-3">The website fills in the tracker sheet by itself: who signed up for each week, card payments, and which forms are done.</p>
      <p className="mt-2"><strong>Zelle:</strong> payments that match a family are added by themselves. The Zelle page shows any that need a look.</p>
      <p className="mt-2"><strong>Checks and PayPal:</strong> the website can't see these. On the week's tab, set Payment Status and Payment Method, and type the amount under Net.</p>
      <p className="mt-2"><strong>To cancel someone:</strong> set their Payment Status to CANCELLED. If you delete their row, the website adds it back.</p>
      <p role="status" className="mt-4 font-bold">{state}</p>
      {data.notes.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {error && <div className="mt-3"><FormError>{error}</FormError></div>}
      {data.on && data.hasSheet && <button type="button" onClick={() => void update()} disabled={busy} className="btn btn-line mt-4 !px-5 !py-3">{busy ? "Updating…" : "Update now"}</button>}
    </section>
  );
}

export function FormLinks({ year }: { year: number }) {
  return (
    <section className="max-w-3xl">
      <p className="text-lg">Only Summer {year} uses these. Changing them doesn't touch any other summer.</p>
      <p className="mt-3">To change questions, edit the form in Google Forms. The website shows the new version within about 5 minutes. After a change, press "Check it works".</p>
      <Load query={useSettings()} what="forms">
        {({ forms: { value: all } }) => {
          const row = (f: (typeof FORMS)[number]) => <FormRow key={f.key} form={f} year={year} all={all} />;
          return (
            <ul key={year} className="mt-4 border-t border-line">
              {FORMS.filter((f) => f.key !== "tracker" && !LOCATIONS.some((l) => l.id === f.key && !isShown(l.id))).map(row)}
              {(all[year]?.extra ?? []).map((f) => <ExtraRow key={f.id} form={f} year={year} all={all} />)}
              <AddForm year={year} all={all} />
              {FORMS.filter((f) => f.key === "tracker").map(row)}
            </ul>
          );
        }}
      </Load>
      <ExpensesSheet key={year} year={year} />
    </section>
  );
}

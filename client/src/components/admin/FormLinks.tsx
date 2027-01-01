import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { AdminExpenses } from "@shared/admin";
import { isShown, SHOWN_LOCATIONS, LOCATIONS, NO_LINKS, type FormsSetting, type SummerLinks } from "@shared/site-settings";
import { FormError } from "@/components/ui/field";
import { api } from "@/lib/session";
import { useSave, useSettings } from "./settings";
import { queryClient } from "@/lib/queryClient";
import { inputClass, Load, useAdmin } from "./ui";

const FORMS: { key: keyof SummerLinks; title: string; note: string; optional?: boolean }[] = [
  { key: "lexington", title: SHOWN_LOCATIONS.length > 1 ? "Lexington registration" : "Registration form", note: "Step 2 of signing up" },
  { key: "newton-wellesley", title: "Newton registration", note: "Step 2 of signing up" },
  { key: "wayland", title: "Wayland registration", note: "Step 2 of signing up" },
  { key: "health", title: "Health and emergency form", note: "Parents fill this in after paying" },
  { key: "questionnaire", title: "Student questionnaire", note: "Students can fill this in after paying. Families see it as optional, and reminder emails leave it out", optional: true },
  { key: "tracker", title: "Tracker sheet", note: "Every sign-up, a tab for each week, and your expenses" },
];
const plain = (url: string) => url.replace(/\?embedded=true$/, "").replace(/\/export\?format=csv&gid=(\d+)$/, "/edit#gid=$1");

function FormRow({ form, year, all }: { form: (typeof FORMS)[number]; year: number; all: FormsSetting }) {
  const mine = all[year] ?? NO_LINKS;
  const { save, busy, error, setError } = useSave("forms");
  const [draft, setDraft] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const url = plain(mine[form.key]);
  const isSheet = form.key === "tracker";

  const check = (link: string) => api<{ problem: string | null }>("POST", "/api/admin/check-form", { url: link, form: form.key }).then((r) => r.problem);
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
    if (!link && !form.optional) return setError("Paste a link first.");
    const other = Object.entries(all).find(([y, f]) => Number(y) !== year && link && Object.values(f).some((u) => u && plain(u) === plain(link)));
    if (other && !anyway) return setProblem(`This is the same ${isSheet ? "sheet" : "form"} as Summer ${other[0]}, so the two summers would mix. In Google, make a copy and use that one.`);
    if (link && !anyway) {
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
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(false); }} className="mt-3">
          <input aria-label={`Link for ${form.title}`} value={draft} autoFocus onChange={(e) => { setDraft(e.target.value); setProblem(null); }} placeholder={isSheet ? "https://docs.google.com/spreadsheets/…" : "https://forms.gle/…"} className={inputClass} />
          <p className="mt-1">{isSheet ? 'Open the right tab of the sheet and copy its address. The website tells you if it needs to be shared first.' : `In Google Forms, press Send, then the link icon, and copy that.${form.optional ? " Leave it empty to stop asking for this form." : ""}`}</p>
          {problem && <p role="alert" className="mt-3 rounded-lg bg-mist px-4 py-3">{problem} <button type="button" onClick={() => void submit(true)} className="font-bold text-brand underline">Use it anyway</button></p>}
          {error && <div className="mt-3"><FormError>{error}</FormError></div>}
          <div className="mt-4 flex gap-3">
            <button type="submit" disabled={busy || checking} className="btn !px-5 !py-3">{checking ? "Checking…" : busy ? "Saving…" : "Save"}</button>
            <button type="button" onClick={() => setDraft(null)} className="btn btn-line !px-5 !py-3">Cancel</button>
          </div>
        </form>
      )}
      <p role="status" className={message ? "mt-2" : ""}>{message}</p>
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
        {(all) => <ul className="mt-4 border-t border-line">{FORMS.filter((f) => !LOCATIONS.some((l) => l.id === f.key && !isShown(l.id))).map((f) => <FormRow key={f.key} form={f} year={year} all={all.forms.value} />)}</ul>}
      </Load>
      <ExpensesSheet key={year} year={year} />
    </section>
  );
}

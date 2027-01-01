import { useState } from "react";
import { campWeekSchema, isShown, isTestSeason, SHOWN_LOCATIONS, LOCATIONS, locationsWithoutForm, weekLabel, type CampsSetting, type CampWeekSetting } from "@shared/site-settings";
import { DEPOSIT_DOLLARS } from "@shared/promo";
import type { FormLocation } from "@shared/google-form";
import { FormError } from "@/components/ui/field";
import { useSave, useSettings } from "./settings";
import { inputClass, Load, plural, Row, useAdmin } from "./ui";

const STATUS: Record<CampWeekSetting["status"], string> = { open: "Open for sign-ups", full: "Full", hidden: "Hidden from the website" };
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const placeName = (id: FormLocation) => LOCATIONS.find((l) => l.id === id)!.name;
const yearOf = (w: CampWeekSetting) => Number(w.start.slice(0, 4));
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);

function newId(location: FormLocation, start: string, taken: string[]) {
  const base = `${LOCATIONS.find((l) => l.id === location)!.prefix}-${start}`;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

function WeekForm({ start, signedUp, year, weeks, busy, error, onSave, onCancel }: {
  start?: CampWeekSetting; /** Undefined until counted. */ signedUp?: number; year: number; weeks: CampWeekSetting[]; busy: boolean; error: string; onSave: (w: CampWeekSetting) => void; onCancel?: () => void;
}) {
  const [w, setW] = useState({
    name: start?.name ?? "", location: start?.location ?? ("lexington" as FormLocation), start: start?.start ?? "", end: start?.end ?? "",
    price: start ? String(start.price) : "", max: start?.max ? String(start.max) : "", venue: start?.venue ?? "", address: start?.address ?? "", status: start?.status ?? ("open" as const),
  });
  const [problem, setProblem] = useState("");
  const set = (change: Partial<typeof w>) => setW({ ...w, ...change });
  const places = Array.from(new Map(weeks.filter((x) => isShown(x.location)).map((x) => [x.venue, x.address])));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (w.name) {
      const same = weeks.find((x) => x.id !== start?.id && x.name?.toLowerCase() === w.name.trim().toLowerCase() && yearOf(x) === year);
      if (same) return setProblem("Another week already has that name.");
    }
    if (!w.start || !w.end) return setProblem("Choose the first and last day.");
    if (Number(w.start.slice(0, 4)) !== year || Number(w.end.slice(0, 4)) !== year) return setProblem(`Those dates aren't in ${year}. Choose that summer at the top of the page instead.`);
    const parsed = campWeekSchema.safeParse({ ...w, name: w.name.trim() || undefined, price: w.price ? Number(w.price) : undefined, max: w.max.trim() ? Number(w.max) : undefined, id: start?.id ?? newId(w.location, w.start, weeks.map((x) => x.id)) });
    if (!parsed.success) return setProblem(parsed.error.issues[0].message);
    setProblem("");
    onSave(parsed.data);
  };
  const label = "mb-1.5 block font-bold";
  return (
    <form noValidate onSubmit={submit} className="rounded-lg bg-mist p-5 sm:p-6">
      <div className="grid gap-5 sm:grid-cols-2">
        {!start && SHOWN_LOCATIONS.length > 1 && (
          <label className="sm:col-span-2"><span className={label}>Location</span>
            <select value={w.location} onChange={(e) => set({ location: e.target.value as FormLocation })} className={inputClass}>{SHOWN_LOCATIONS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        )}
        {start?.name && (
          <label className="flex items-center gap-3 sm:col-span-2"><input type="checkbox" checked={Boolean(w.name)} className="h-5 w-5"
            onChange={(e) => set(e.target.checked ? { name: start.name!, start: start.start, end: start.end } : { name: "", start: "", end: "" })} />
            <span><strong>The dates aren't decided yet.</strong> Families see "{start.name}". Untick this to choose the dates and price.</span></label>
        )}
        {!w.name && <><label><span className={label}>First day</span>
          <input type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={w.start} onChange={(e) => set({ start: e.target.value, ...(e.target.value && (!w.end || w.end < e.target.value || !start) && { end: addDays(e.target.value, 4) }) })} className={inputClass} /></label>
        <label><span className={label}>Last day</span><input type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={w.end} onChange={(e) => set({ end: e.target.value })} className={inputClass} /></label></>}
        <label><span className={label}>Price, in dollars</span>
          <input type="number" inputMode="decimal" min={0} step="any" value={w.price} onChange={(e) => set({ price: e.target.value })} className={inputClass} />
          <span className="mt-1 block text-base">The deposit is always ${DEPOSIT_DOLLARS}.</span></label>
        <label><span className={label}>Sign-ups</span>
          <select value={w.status} onChange={(e) => set({ status: e.target.value as CampWeekSetting["status"] })} className={inputClass}>{Object.entries(STATUS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="sm:col-span-2"><span className={label}>Most sign-ups (optional)</span>
          <input type="number" inputMode="numeric" min={1} step={1} value={w.max} onChange={(e) => set({ max: e.target.value })} placeholder="No limit" className={inputClass} />
          <span className="mt-1 block text-base">The week closes by itself when this many students have paid a deposit or in full.{signedUp !== undefined && ` ${plural(signedUp, "student has", "students have")} so far.`} If someone cancels or is refunded, their spot opens up again.</span></label>
        <label><span className={label}>Place</span>
          <input list="camp-places" value={w.venue} onChange={(e) => { const known = places.find(([name]) => name === e.target.value); set({ venue: e.target.value, ...(known && { address: known[1] }) }); }} placeholder="Temple Emunah" className={inputClass} />
          <datalist id="camp-places">{places.map(([name]) => <option key={name} value={name} />)}</datalist></label>
        <label><span className={label}>Address</span><input value={w.address} onChange={(e) => set({ address: e.target.value })} placeholder="9 Piper Rd, Lexington, MA 02421" className={inputClass} /></label>
      </div>
      {start && <p className="mt-5">Families who paid by card keep the price they signed up at. Tell families yourself if the dates or place change.</p>}
      {(problem || error) && <div className="mt-5"><FormError>{problem || error}</FormError></div>}
      <div className="mt-6 flex gap-3">
        <button type="submit" disabled={busy} className="btn !px-5 !py-3">{busy ? "Saving…" : start ? "Save changes" : "Add week"}</button>
        {onCancel && <button type="button" onClick={onCancel} disabled={busy} className="btn btn-line !px-5 !py-3">Cancel</button>}
      </div>
    </form>
  );
}

export function Weeks({ year, onForms }: { year: number; onForms: () => void }) {
  const query = useSettings();
  const counts = useAdmin<Record<string, number>>("week-counts").data;
  const { save, busy, error, setError } = useSave("camps");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState("");
  const [done, setDone] = useState("");

  return (
    <Load query={query} what="weeks">
      {({ camps: { value: camps }, forms: { value: forms } }) => {
        const send = async (from: string, next: CampsSetting, message: string) => {
          setSaving(from);
          setDone("");
          const ok = await save(next);
          if (ok) setDone(message);
          return ok;
        };
        const add = async (w: CampWeekSetting) => { if (await send("new", { ...camps, weeks: [...camps.weeks, w] }, `${weekLabel(w)} added.`)) setAdding(false); };
        const signedUp = (w: CampWeekSetting) => (counts ? counts[w.id] ?? 0 : undefined);
        const isFull = (w: CampWeekSetting) => w.status === "open" && w.max !== undefined && (signedUp(w) ?? 0) >= w.max;
        const list = (weeks: CampWeekSetting[]) => (
          <ul>
            {[...weeks].sort((a, b) => LOCATIONS.findIndex((l) => l.id === a.location) - LOCATIONS.findIndex((l) => l.id === b.location) || a.start.localeCompare(b.start)).map((w) => (
              <Row key={w.id} title={weekLabel(w)} sub={SHOWN_LOCATIONS.length > 1 ? `${placeName(w.location)}, ${w.venue}` : w.venue} side={<><strong>${w.price}</strong><br />{w.end < today ? "Finished" : isFull(w) ? "Full" : STATUS[w.status]}{counts && <><br />{w.max ? `${signedUp(w)} of ${w.max} spots taken` : `${signedUp(w)} signed up`}</>}</>}>
                <WeekForm year={year} key={JSON.stringify(w)} start={w} signedUp={signedUp(w)} weeks={camps.weeks} busy={busy} error={saving === w.id ? error : ""}
                  onSave={(next) => void send(w.id, { ...camps, weeks: camps.weeks.map((x) => (x.id === w.id ? next : x)) }, `${weekLabel(next)} saved.`)} />
                <button type="button" disabled={busy} className="mt-4 py-1 font-bold text-destructive underline"
                  onClick={() => window.confirm(`Delete ${weekLabel(w)} in ${placeName(w.location)}?`) && void send(w.id, { ...camps, weeks: camps.weeks.filter((x) => x.id !== w.id) }, `${weekLabel(w)} deleted.`)}>
                  Delete this week
                </button>
              </Row>
            ))}
          </ul>
        );
        const now = camps.weeks.filter((w) => yearOf(w) === year && isShown(w.location));
        const shown = now.filter((w) => w.status !== "hidden");
        const free = shown.filter((w) => w.price === 0).length;
        const isCurrent = camps.year === year;
        const missing = locationsWithoutForm(camps, forms);
        const switchHere = () => {
          if (window.confirm(`Make the website about Summer ${year} instead of Summer ${camps.year}? ${camps.open ? "Registration will close until you open it again. " : ""}Summer ${camps.year}'s sign-ups stay on its own page here.`)) void send("top", { ...camps, year, open: false }, `The website is now about Summer ${year}.`);
        };
        const toggle = () => {
          if (!camps.open && !shown.length) { setSaving("top"); return setError(`Add a week for Summer ${camps.year} first.`); }
          if (!camps.open && missing.length) { setSaving("top"); return setError(`Add the ${year} registration form${SHOWN_LOCATIONS.length > 1 ? ` for ${missing.map((l) => l.name).join(" and ")}` : ""} first, under Forms.`); }
          const question = camps.open
            ? `Close registration? The website will say "Summer ${camps.year} weeks coming soon" and nobody can sign up. Families who already signed up aren't affected.`
            : `Open registration for Summer ${camps.year}? Families can sign up and pay for ${plural(shown.length, "week")} right away.${free ? ` CAREFUL: ${plural(free, "week costs", "weeks cost")} $0, so anyone can sign up without paying.` : ""}`;
          if (window.confirm(question)) void send("top", { ...camps, open: !camps.open }, camps.open ? "Registration is closed." : "Registration is open.");
        };
        return (
          <>
            <section className="rounded-lg bg-mist p-5 sm:flex sm:items-center sm:justify-between sm:gap-8 sm:p-6">
              {isCurrent ? (
                <>
                  <div>
                    <h2 className="text-2xl font-black text-brand">Registration is {camps.open ? "open" : "closed"}</h2>
                    <p className="mt-1">{camps.open ? `Families can sign up for Summer ${year}.` : `The website says "Summer ${year} weeks coming soon".`}</p>
                    {!camps.open && <p className="mt-1">Before you open it, add this summer's weeks and its <button type="button" onClick={onForms} className="font-bold text-brand underline">registration forms</button>.</p>}
                    {isTestSeason() && <p className="mt-1">On this computer only, 2026 stays open for testing until you open registration.</p>}
                  </div>
                  <button type="button" onClick={toggle} disabled={busy} className={`btn mt-5 shrink-0 !px-5 !py-3 sm:mt-0 ${camps.open ? "btn-line" : ""}`}>{camps.open ? "Close registration" : "Open registration"}</button>
                </>
              ) : (
                <>
                  <p>The website is about Summer {camps.year} right now, so families can't see these weeks.</p>
                  {year > camps.year && <button type="button" onClick={switchHere} disabled={busy} className="btn mt-5 shrink-0 !px-5 !py-3 sm:mt-0">Switch the website to {year}</button>}
                </>
              )}
            </section>
            {saving === "top" && error && <div className="mt-4"><FormError>{error}</FormError></div>}
            <p role="status" className={done ? "mt-5 font-bold text-emerald-800" : ""}>{done}</p>

            {isCurrent && (free > 0 || camps.practice) && (
              <section className="mt-6 rounded-lg border border-line p-5 sm:p-6">
                <label className="flex cursor-pointer items-start justify-between gap-6">
                  <span>
                    <span className="block text-lg font-bold">Practice deposits and final payments</span>
                    <span className="mt-1 block">
                      Your $0 weeks show a $500 price and a ${DEPOSIT_DOLLARS} deposit, but checkout is free. A deposit leaves a balance on the parent's dashboard, and paying that is free too. Weeks with a real price aren't affected.
                    </span>
                    {camps.practice && camps.open && <span className="mt-2 block font-bold">Anyone can sign up for free while this is on, and they're recorded as if they paid. Turn it off before families register.</span>}
                  </span>
                  <input type="checkbox" checked={camps.practice === true} disabled={busy} className="mt-1 h-6 w-6 shrink-0 accent-[rgb(var(--brand))]"
                    onChange={(e) => void send("top", { ...camps, practice: e.target.checked }, e.target.checked ? "Practice is on." : "Practice is off.")} />
                </label>
              </section>
            )}

            <h2 className="mt-10 border-b-2 border-brand pb-3 text-2xl font-black text-brand">Weeks</h2>
            {now.length ? list(now) : <p className="py-5 text-lg">No weeks yet.</p>}
            <div className="mt-6">
              {adding
                ? <WeekForm year={year} weeks={camps.weeks} busy={busy} error={saving === "new" ? error : ""} onSave={(w) => void add(w)} onCancel={() => { setAdding(false); setError(""); }} />
                : <button type="button" onClick={() => { setAdding(true); setDone(""); setError(""); }} className="btn">Add a week</button>}
            </div>
          </>
        );
      }}
    </Load>
  );
}

import { useState } from "react";
import { describeRule, promoCodeSchema, type PromoCode } from "@shared/promo";
import { campToday, campYear, isShown, weekLabel, type CampWeekSetting } from "@shared/site-settings";
import { FormError } from "@/components/ui/field";
import { useSave, useSettings } from "./settings";
import { inputClass, Load, plural, Row, useAdmin } from "./ui";

const GROUPS: Record<PromoCode["group"], string> = { promo: "Promo codes", parent: "Parent codes", staff: "Teacher and TA codes" };
const longDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const hasEnded = (c: PromoCode) => Boolean(c.expires && campToday() > c.expires);

function summary(c: PromoCode, weeks: CampWeekSetting[]) {
  const which = c.weeks.map((id) => weeks.find((w) => w.id === id)).filter((w): w is CampWeekSetting => Boolean(w)).map((w) => weekLabel(w).replace(/, \d{4}$/, ""));
  return [describeRule(c), c.on === "full" ? "full payments only" : "deposits too", which.length && `only ${which.join(" and ")}`].filter(Boolean).join(", ");
}

function CodeForm({ start, weeks, busy, error, onSave, onCancel }: {
  start?: PromoCode; weeks: CampWeekSetting[]; busy: boolean; error: string;
  onSave: (codes: PromoCode[]) => void; onCancel?: () => void;
}) {
  const [code, setCode] = useState(start?.code ?? "");
  const [off, setOff] = useState(start?.off ?? "dollars");
  const [amount, setAmount] = useState(start ? String(start.amount) : "");
  const [on, setOn] = useState(start?.on ?? "full");
  const [only, setOnly] = useState(start?.weeks ?? []);
  const [expires, setExpires] = useState(start?.expires ?? "");
  const [maxUses, setMaxUses] = useState(start?.maxUses ? String(start.maxUses) : "");
  const [group, setGroup] = useState(start?.group ?? "promo");
  const [problem, setProblem] = useState("");
  const [someWeeks, setSomeWeeks] = useState(only.length > 0);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const names = start ? [code] : code.split(/[,\n]/).filter((c) => c.trim());
    if (!names.length) return setProblem("Enter a code.");
    if (!amount.trim()) return setProblem("Enter an amount.");
    if (someWeeks && !only.length) return setProblem("Choose at least one week, or pick every week.");
    const codes: PromoCode[] = [];
    for (const name of names) {
      const parsed = promoCodeSchema.safeParse({
        code: name, group, off, amount: Number(amount), on, weeks: someWeeks ? only : [],
        maxUses: maxUses ? Number(maxUses) : null, expires: expires || null,
        countFrom: start ? start.countFrom : new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
      });
      if (!parsed.success) return setProblem(names.length > 1 ? `${name.trim()}: ${parsed.error.issues[0].message}` : parsed.error.issues[0].message);
      codes.push(parsed.data);
    }
    setProblem("");
    onSave(codes);
  };

  const label = "mb-1.5 block font-bold";
  return (
    <form onSubmit={submit} className="rounded-lg bg-mist p-5 sm:p-6">
      <div className="grid gap-5 sm:grid-cols-2">
        {!start && (
          <label className="sm:col-span-2"><span className={label}>Code</span>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="SUMMER27" autoFocus autoCapitalize="characters" autoComplete="off" className={inputClass} />
            <span className="mt-1 block text-base">To add several at once, put commas between them.</span></label>
        )}
        <label><span className={label}>What it does</span>
          <select value={off} onChange={(e) => setOff(e.target.value as PromoCode["off"])} className={inputClass}>
            <option value="dollars">Takes dollars off the order</option><option value="percent">Takes a percentage off</option><option value="price">Sets the price of each week</option>
          </select></label>
        <label><span className={label}>{off === "dollars" ? "Dollars off" : off === "percent" ? "Percent off" : "Price per week, in dollars"}</span>
          <input type="number" inputMode="decimal" min={0} max={off === "percent" ? 100 : 5000} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} /></label>
        <label><span className={label}>Works on</span>
          <select value={on} onChange={(e) => setOn(e.target.value as PromoCode["on"])} className={inputClass}><option value="full">Full payments only</option><option value="any">Full payments and deposits</option></select></label>
        <label><span className={label}>Which weeks</span>
          <select value={someWeeks ? "some" : "all"} onChange={(e) => setSomeWeeks(e.target.value === "some")} className={inputClass}><option value="all">Every week</option><option value="some">Only some weeks</option></select></label>
        {someWeeks && (
          <fieldset className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
            <legend className="sr-only">Weeks it works for</legend>
            {weeks.map((w) => (
              <label key={w.id} className="flex items-center gap-3">
                <input type="checkbox" checked={only.includes(w.id)} onChange={(e) => setOnly(e.target.checked ? [...only, w.id] : only.filter((id) => id !== w.id))} className="h-5 w-5 accent-brand" />
                {weekLabel(w)}, {w.venue}
              </label>
            ))}
          </fieldset>
        )}
        <label><span className={label}>Last day it works</span>
          <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} className={inputClass} /><span className="mt-1 block text-base">Leave empty for no end date.</span></label>
        <label><span className={label}>How many times it can be used each summer</span>
          <input type="number" inputMode="numeric" min={1} step={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} className={inputClass} /><span className="mt-1 block text-base">Leave empty for no limit.</span></label>
        <label><span className={label}>List it under</span>
          <select value={group} onChange={(e) => setGroup(e.target.value as PromoCode["group"])} className={inputClass}>{Object.entries(GROUPS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      </div>
      {(problem || error) && <div className="mt-5"><FormError>{problem || error}</FormError></div>}
      <div className="mt-6 flex gap-3">
        <button type="submit" disabled={busy} className="btn !px-5 !py-3">{busy ? "Saving…" : start ? "Save changes" : "Add code"}</button>
        {onCancel && <button type="button" onClick={onCancel} disabled={busy} className="btn btn-line !px-5 !py-3">Cancel</button>}
      </div>
    </form>
  );
}

export function PromoCodes() {
  const query = useSettings();
  const uses = useAdmin<Record<string, number>>("code-uses");
  const { save, busy, error, setError } = useSave("codes");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(""); // which form the error belongs to
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [done, setDone] = useState("");

  return (
    <Load query={query} what="codes">
      {({ codes: { value: codes }, camps }) => {
        const rows = codes.filter((c) => (!group || c.group === group) && c.code.includes(search.trim().toUpperCase()));
        const weeks = camps.value.weeks.filter((w) => isShown(w.location)).sort((a, b) => b.start.localeCompare(a.start));
        const send = async (from: string, next: PromoCode[], message: string) => {
          setSaving(from);
          setDone("");
          if (!(await save(next))) return false;
          setDone(message);
          void uses.refetch();
          return true;
        };
        const add = async (added: PromoCode[]) => {
          const taken = added.find((a, i) => codes.some((c) => c.code === a.code) || added.findIndex((b) => b.code === a.code) !== i);
          if (taken) { setSaving("new"); return setError(`${taken.code} is already on the list.`); }
          if (await send("new", [...added, ...codes], `${added.map((a) => a.code).join(", ")} added. ${added.length === 1 ? "It works" : "They work"} now.`)) setAdding(false);
        };
        return (
          <>
            {adding
              ? <CodeForm weeks={weeks} busy={busy} error={saving === "new" ? error : ""} onSave={(c) => void add(c)} onCancel={() => { setAdding(false); setError(""); }} />
              : <button type="button" onClick={() => { setAdding(true); setDone(""); setError(""); }} className="btn">Add a code</button>}
            <p role="status" className={done ? "mt-5 font-bold text-emerald-800" : ""}>{done}</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              <label><span className="mb-1.5 block font-bold">Find a code</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} className={inputClass} /></label>
              <label><span className="mb-1.5 block font-bold">Show</span>
                <select value={group} onChange={(e) => setGroup(e.target.value)} className={inputClass}><option value="">All codes</option>{Object.entries(GROUPS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            </div>
            <p className="mt-6 border-b-2 border-brand pb-3"><strong>{plural(rows.length, "code")}.</strong> Uses are for Summer {campYear()} and start again each summer.</p>
            {uses.error && <div className="mt-4"><FormError>{uses.error.message}</FormError></div>}
            <ul>
              {rows.map((c) => {
                const used = uses.data?.[c.code];
                const usedUp = c.maxUses !== null && used !== undefined && used >= c.maxUses;
                return (
                  <Row key={c.code} title={c.code} sub={summary(c, weeks)}
                    side={<>
                      <strong>{hasEnded(c) ? "Ended" : usedUp ? "Used up" : c.expires ? `Until ${longDay(c.expires)}` : "Working"}</strong><br />
                      {used === undefined ? (uses.error ? "" : "Counting…") : c.maxUses ? `Used ${used} of ${plural(c.maxUses, "time")}` : `Used ${plural(used, "time")}`}
                    </>}>
                    <CodeForm key={JSON.stringify(c)} start={c} weeks={weeks} busy={busy} error={saving === c.code ? error : ""}
                      onSave={([next]) => void send(c.code, codes.map((x) => (x.code === c.code ? next : x)), `${c.code} saved.`)} />
                    <button type="button" disabled={busy} className="mt-4 py-1 font-bold text-destructive underline"
                      onClick={() => window.confirm(`Remove ${c.code}? It will stop working right away. Families who already used it keep their discount.`) && void send(c.code, codes.filter((x) => x.code !== c.code), `${c.code} removed.`)}>
                      Remove this code
                    </button>
                  </Row>
                );
              })}
            </ul>
            {!rows.length && <p className="py-6 text-lg">No codes match.</p>}
          </>
        );
      }}
    </Load>
  );
}

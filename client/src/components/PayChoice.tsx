import { useId } from "react";

export type PayWith = "card" | "zelle";
const WAYS: { id: PayWith; name: string; note: string }[] = [
  { id: "card", name: "Card", note: "3.6% fee" },
  { id: "zelle", name: "Zelle", note: "No fee" },
];

/** Card or Zelle. The button that goes on to payment follows this. */
export function PayChoice({ value, onChange, ask = false }: { /** Null until they choose. */ value: PayWith | null; /** They tried to go on without choosing. */ ask?: boolean; onChange: (way: PayWith) => void }) {
  const group = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-bold text-brand">How do you want to pay?</legend>
      <div className="grid grid-cols-2 gap-2">
        {WAYS.map((way) => {
          const on = value === way.id;
          return (
            <label key={way.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border-2 px-2 py-2 min-[360px]:gap-3 min-[360px]:px-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${on ? "border-brand bg-mist" : `${ask ? "border-brand" : "border-line"} hover:bg-mist/60`}`}>
              <input type="radio" name={group} checked={on} onChange={() => onChange(way.id)} className="sr-only" />
              <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${on ? "border-brand" : "border-ink/40"}`}>{on && <span className="h-2.5 w-2.5 rounded-full bg-brand" />}</span>
              <span className="min-w-0 leading-tight"><span className="block font-bold text-brand">{way.name}</span><span className="whitespace-nowrap text-sm text-ink/75">{way.note}</span></span>
            </label>
          );
        })}
      </div>
      <p role="alert" className={ask ? "mt-2 font-bold text-red-700" : ""}>{ask && "Choose Card or Zelle to continue."}</p>
    </fieldset>
  );
}

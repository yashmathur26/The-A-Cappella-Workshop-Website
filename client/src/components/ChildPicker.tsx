import { Minus, Plus } from "lucide-react";
import type { DashboardCamper } from "@shared/parent-forms";

/** "new", or the id of a child who has signed up before. */
export type PickedChild = string | null;

export const sameName = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Weeks a child already has this summer or later. */
export const bookedWeeks = (camper?: DashboardCamper) => (camper?.enrollments ?? []).filter((e) => !e.isPast);

/** First question for a parent who has signed up a child before. One child per checkout. */
export function ChildPicker({ campers, picked, onPick, onNext }: { campers: DashboardCamper[]; picked: PickedChild; onPick: (child: string) => void; /** Pressed, even if already picked. Not for arrow keys, which only move between them. */ onNext: () => void }) {
  const options = [
    ...campers.map((c) => ({ id: c.id, name: c.name, note: bookedWeeks(c).map((w) => w.weekLabel.replace(/, \d{4}$/, "")).join(", ") || "No weeks yet" })),
    { id: "new", name: "Another child", note: "Someone new to camp" },
  ];
  return (
    <fieldset id="who" className="scroll-mt-28 mb-14 w-full max-w-3xl lg:mb-20 lg:max-w-none">
      <legend className="display mb-2 text-2xl text-brand lg:text-3xl">Who are you signing up?</legend>
      <p className="mb-6 text-lg text-ink/85">Pick a child you've signed up before, or someone new.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {options.map((o) => (
          <label key={o.id} onClick={(e) => { if (e.detail > 0) onNext(); }} className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${picked === o.id ? "border-brand bg-mist" : "border-line hover:border-brand"}`}>
            <input type="radio" name="child" checked={picked === o.id} onChange={() => onPick(o.id)} className="mt-1 h-5 w-5 shrink-0 accent-[rgb(var(--brand))]" />
            <span className="min-w-0">
              <span className="block break-words text-lg font-bold text-brand">{o.name}</span>
              <span className="block text-base text-ink/75">{o.note}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** How many children this parent is signing up, and how many are paid for. */
export type ChildCount = { total: number; done: number };
const MOST = 10;
// Kept through the trip to Stripe and back, in this tab only.
const COUNT = "register-children";
export function readChildCount(): ChildCount {
  const [total, done] = (sessionStorage.getItem(COUNT) ?? "").split("/").map(Number);
  return total > 1 && total <= MOST && done >= 0 && done < total ? { total, done } : { total: 1, done: 0 };
}
export const saveChildCount = ({ total, done }: ChildCount) => (total > 1 && done < total ? sessionStorage.setItem(COUNT, `${total}/${done}`) : sessionStorage.removeItem(COUNT));

export const ANY_TIME = "You can also sign up another child any time. Just sign in and go to Register.";

/** Asks how many children, and says which one this is. Each is signed up and paid for in turn. */
export function ChildCounter({ count, name, onChange, className = "" }: { count: ChildCount; name: string; onChange: (count: ChildCount) => void; className?: string }) {
  const { total, done } = count;
  const button = "grid h-11 w-11 place-items-center rounded-lg border-2 border-brand text-brand transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:border-line disabled:text-ink/40";
  return (
    <div className={className}>
      <p className="font-bold text-brand">How many children are you signing up?</p>
      <div role="group" aria-label="Number of children" className="mt-3 flex items-center gap-2">
        <button type="button" className={button} aria-label="One fewer child" disabled={total <= done + 1} onClick={() => onChange({ total: total - 1, done })}><Minus size={18} /></button>
        <span aria-live="polite" className="w-12 text-center text-2xl font-black tabular-nums text-brand">{total}</span>
        <button type="button" className={button} aria-label="One more child" disabled={total >= MOST} onClick={() => onChange({ total: total + 1, done })}><Plus size={18} /></button>
      </div>
      {total > 1 && (
        <p className="mt-3 break-words text-base">
          <strong className="text-brand">Child {done + 1} of {total}{name && `: ${name}`}.</strong>{" "}
          {done + 1 < total ? `Pay for ${name || "this child"}, then child ${done + 2}'s sign-up comes right after.` : "This is the last one."}
        </p>
      )}
      {total === 1 && name && <p className="mt-3 break-words text-base">Signing up <strong className="text-brand">{name}</strong></p>}
      <p className="mt-2 text-base text-ink/75">{ANY_TIME}</p>
    </div>
  );
}

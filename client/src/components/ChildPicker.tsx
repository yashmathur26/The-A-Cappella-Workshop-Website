import { useId } from "react";
import { Check, Minus, Plus } from "lucide-react";
import type { DashboardCamper } from "@shared/parent-forms";

/** "new", or the id of a child who has signed up before. */
export type PickedChild = string | null;

export const sameName = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Weeks a child already has this summer or later. */
export const bookedWeeks = (camper?: DashboardCamper) => (camper?.enrollments ?? []).filter((e) => !e.isPast);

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

type Props = {
  count: ChildCount; onCount: (count: ChildCount) => void;
  /** Children signed up before. With none there's nobody to choose between, so it only asks how many. */
  campers: DashboardCamper[]; picked: PickedChild; onPick: (child: string) => void;
  /** Pressed, even if already picked. Not for arrow keys, which only move between them. */ onNext: () => void;
  /** Who it's for, once known. */ name: string;
  className?: string;
};

/** How many children, and which one this is. Each is signed up and paid for in turn. */
export function ChildChooser({ count, onCount, campers, picked, onPick, onNext, name, className = "" }: Props) {
  const { total, done } = count;
  const group = useId();
  const step = "grid h-11 w-11 place-items-center text-brand transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:text-ink/30 disabled:hover:bg-transparent";
  const options = [
    ...campers.map((c) => ({ id: c.id, name: c.name, note: bookedWeeks(c).map((w) => w.weekLabel.replace(/, \d{4}$/, "")).join(", ") })),
    { id: "new", name: "New child", note: "" },
  ];
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-4">
        <p className="font-bold leading-snug text-brand">How many children are you signing up?</p>
        <div role="group" aria-label="Number of children" className="flex shrink-0 items-center overflow-hidden rounded-lg border border-line">
          <button type="button" className={step} aria-label="One fewer child" disabled={total <= done + 1} onClick={() => onCount({ total: total - 1, done })}><Minus size={16} /></button>
          <span aria-live="polite" className="w-6 text-center text-lg font-black tabular-nums text-brand">{total}</span>
          <button type="button" className={step} aria-label="One more child" disabled={total >= MOST} onClick={() => onCount({ total: total + 1, done })}><Plus size={16} /></button>
        </div>
      </div>

      {campers.length > 0 && (
        <fieldset className="mt-4 min-w-0">
          <legend className="mb-2 text-base text-ink/75">{total > 1 ? `Who is child ${done + 1} of ${total}?` : "Who is it for?"}</legend>
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {options.map((o) => (
              <label
                key={o.id}
                onClick={(e) => { if (e.detail > 0) onNext(); }}
                className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-brand ${picked === o.id ? "bg-mist" : "hover:bg-mist/60"}`}
              >
                <input type="radio" name={group} checked={picked === o.id} onChange={() => onPick(o.id)} className="sr-only" />
                <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors ${picked === o.id ? "border-brand bg-brand text-white" : "border-ink/40 text-ink/60"}`}>
                  {picked === o.id ? <Check size={13} strokeWidth={3} /> : o.id === "new" && <Plus size={13} />}
                </span>
                <span className="max-w-[75%] shrink-0 break-words font-bold leading-snug text-brand">{o.name}</span>
                {o.note && <span className="min-w-0 flex-1 truncate text-right text-sm text-ink/75">{o.note}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <p className="mt-3 break-words text-sm leading-relaxed text-ink/75">
        {total > 1 ? (
          <><strong className="text-brand">Child {done + 1} of {total}{name && `: ${name}`}.</strong> {done + 1 < total ? `Pay for ${name || "this child"}, then child ${done + 2}'s sign-up comes right after.` : "This is the last one."}</>
        ) : ANY_TIME}
      </p>
    </div>
  );
}

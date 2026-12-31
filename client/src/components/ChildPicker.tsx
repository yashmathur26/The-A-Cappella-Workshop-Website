import { useState } from "react";
import type { DashboardCamper } from "@shared/parent-forms";

/** "new", or the id of a child who has signed up before. */
export type PickedChild = string | null;

export const sameName = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Weeks a child already has this summer or later. */
export const bookedWeeks = (camper?: DashboardCamper) => (camper?.enrollments ?? []).filter((e) => !e.isPast);

/** First question for a parent who has signed up a child before. One child per checkout. */
export function ChildPicker({ campers, picked, onPick }: { campers: DashboardCamper[]; picked: PickedChild; onPick: (child: string) => void }) {
  const options = [
    ...campers.map((c) => ({ id: c.id, name: c.name, note: bookedWeeks(c).map((w) => w.weekLabel.replace(/, \d{4}$/, "")).join(", ") || "No weeks yet" })),
    { id: "new", name: "Another child", note: "Someone new to camp" },
  ];
  return (
    <fieldset className="mb-14 w-full max-w-3xl lg:mb-20 lg:max-w-none">
      <legend className="display mb-2 text-2xl text-brand lg:text-3xl">Who are you signing up?</legend>
      <p className="mb-6 text-lg text-ink/85">One child at a time. You can add the next one right after you pay.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {options.map((o) => (
          <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${picked === o.id ? "border-brand bg-mist" : "border-line hover:border-brand"}`}>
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

// Kept through the trip to Stripe and back, in this tab only.
const NEXT_CHILD = "register-another-child";
export const wantsAnotherChild = () => sessionStorage.getItem(NEXT_CHILD) === "1";
export const setWantsAnotherChild = (yes: boolean) => (yes ? sessionStorage.setItem(NEXT_CHILD, "1") : sessionStorage.removeItem(NEXT_CHILD));

/** In the cart: which child it's for, and whether another comes after. */
export function CartChild({ name }: { name: string }) {
  const [another, setAnother] = useState(wantsAnotherChild);
  return (
    <div className="mb-6">
      {name && <p className="mb-3 break-words text-lg">Signing up <strong className="text-brand">{name}</strong></p>}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 transition-colors hover:border-brand">
        <input type="checkbox" checked={another} onChange={(e) => { setAnother(e.target.checked); setWantsAnotherChild(e.target.checked); }} className="mt-1 h-5 w-5 shrink-0 accent-[rgb(var(--brand))]" />
        <span className="min-w-0">
          <span className="block font-bold text-brand">I'm signing up another child too</span>
          <span className="block text-base text-ink/75">{another ? `Pay for ${name || "this child"} first. The next child's sign-up comes right after.` : "You can add them right after you pay."}</span>
        </span>
      </label>
    </div>
  );
}

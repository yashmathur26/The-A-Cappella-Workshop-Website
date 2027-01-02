import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { GoogleFormFields } from "@/components/GoogleFormFields";
import { api, ApiError } from "@/lib/session";
import type { CartItem } from "@/lib/cart";
import { properName } from "@shared/names";
import { findField, type FormAnswers, type FormLocation, type FormView } from "@shared/google-form";

export type RegistrationContact = { parentEmail: string; childName: string; parentName: string };

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** What the cart already tells us: the weeks, and full payment or deposit. */
function fromCart(view: FormView, cart: CartItem[]): FormAnswers {
  const known: FormAnswers = {};
  const weeks = findField(view, "weeks");
  if (weeks) {
    // "August 10–14, 2026" in the cart is "August 10-14" on the form.
    const picked = cart.map((item) => weeks.options.find((o) => `${plain(item.label)} `.startsWith(`${plain(o)} `)));
    if (picked.length && picked.every(Boolean)) known[weeks.id] = { values: Array.from(new Set(picked as string[])) };
  }
  const plan = findField(view, "plan");
  const types = new Set(cart.map((i) => i.paymentType));
  if (plan && types.size === 1) {
    const option = plan.options.find((o) => (types.has("deposit") ? /deposit/i : /in full/i).test(o));
    if (option) known[plan.id] = { values: [option] };
  }
  return known;
}

/** The location's registration Google Form in our design. Falls back to the Google Form itself. */
export function RegistrationForm({ location, cart, parent, child, last, problemWith, onDone, onUseGoogle, onBar }: {
  location: FormLocation; cart: CartItem[]; parent: { email: string; name: string }; /** A child who has signed up before, to save typing. */ child?: string;
  /** What they answered last time. */ last?: FormAnswers;
  /** Why this student can't be signed up, before anything is sent. */ problemWith: (childName: string) => string | undefined;
  onDone: (contact: RegistrationContact, answers: FormAnswers) => void; onUseGoogle: () => void; onBar: (showing: boolean) => void;
}) {
  const { data: view, isError } = useQuery<FormView>({
    queryKey: [`/api/forms/${location}`], queryFn: () => api("GET", `/api/forms/${location}`), retry: 1, staleTime: 5 * 60_000,
  });
  const email = view && findField(view, "parentEmail");
  const student = view && findField(view, "studentName");
  const parentName = view && findField(view, "parentName");
  // Checkout needs the parent's email and the student's name from this form.
  const unusable = isError || (view && (!view.supported || !email || !student));
  useEffect(() => { if (unusable) onUseGoogle(); }, [unusable, onUseGoogle]);

  const known = useMemo(() => (view ? fromCart(view, cart) : {}), [view, cart]);
  if (!view || unusable || !email || !student) return <p role="status" className="py-10 text-lg">Loading the form…</p>;

  const initial: FormAnswers = {};
  if (parent.email) initial[email.id] = { values: [parent.email] };
  if (parent.name && parentName) initial[parentName.id] = { values: [parent.name] };
  if (child) initial[student.id] = { values: [child] };
  for (const f of view.fields) if (last?.[f.id]) initial[f.id] = last[f.id];
  const first = (answers: FormAnswers, id?: string) => (id ? answers[id]?.values[0]?.trim() : "") ?? "";

  return (
    <GoogleFormFields
      view={view} initial={initial} known={known} submitLabel="Submit form" busyLabel="Sending…" onBar={onBar}
      onSubmit={async (answers) => {
        const problem = problemWith(first(answers, student.id));
        if (problem) throw new ApiError(problem, 400, undefined, student.id);
        await api("POST", `/api/forms/registration/${location}`, { answers });
        onDone({ parentEmail: first(answers, email.id), childName: properName(first(answers, student.id)), parentName: first(answers, parentName?.id) }, answers);
      }}
      footer={(failed) => failed && (
        <p>
          Still not working?{" "}
          <button type="button" onClick={onUseGoogle} className="font-bold text-brand underline">Fill out the Google Form instead</button>
        </p>
      )}
    />
  );
}

/** The student's name was changed after the form was sent, so send it again with the new one. Otherwise nobody could match the payment to a form. */
export async function resendWithName(location: FormLocation, answers: FormAnswers, childName: string): Promise<FormAnswers> {
  const student = findField(await api<FormView>("GET", `/api/forms/${location}`), "studentName");
  if (!student) return answers;
  const fixed = { ...answers, [student.id]: { values: [childName] } };
  await api("POST", `/api/forms/registration/${location}`, { answers: fixed });
  return fixed;
}

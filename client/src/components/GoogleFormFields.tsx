import { useEffect, useId, useRef, useState } from "react";
import { NextBar, nextButton, useReached } from "@/components/NextBar";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { ApiError } from "@/lib/session";
import { checkAnswers, type FormAnswers, type FormField, type FormView } from "@shared/google-form";

const EMPTY = { values: [] as string[] };
const selectClass = "h-12 w-full rounded-lg border border-line bg-white px-3 text-base focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";

function Legend({ field }: { field: FormField }) {
  return (
    <>
      <span className={`block whitespace-pre-line text-base ${field.title.length > 200 ? "" : "font-bold"}`}>
        {field.title}
        {!field.required && <span className="font-normal text-ink/75"> (optional)</span>}
      </span>
      {field.description && <span className="mt-1 block whitespace-pre-line text-base">{field.description}</span>}
    </>
  );
}

function Question({ field, value, onChange, error }: {
  field: FormField; value: FormAnswers[string]; onChange: (v: FormAnswers[string]) => void; error?: string;
}) {
  const name = `q-${field.id}`;
  const errorId = `${name}-error`;
  const described = { "aria-invalid": error ? true : undefined, "aria-describedby": error ? errorId : undefined };
  const text = value.values[0] ?? "";
  const email = /\bemail\b/i.test(field.title);
  const message = error && <p id={errorId} className="mt-2 font-bold text-destructive">{error}</p>;

  if (field.kind === "short" || field.kind === "long") {
    return (
      <div data-field={field.id}>
        <label htmlFor={name} className="mb-1.5 block"><Legend field={field} /></label>
        {field.kind === "short" ? (
          <input
            id={name} type={email ? "email" : /\bphone\b/i.test(field.title) ? "tel" : "text"} value={text} maxLength={5000} {...described}
            autoComplete={/^parent/i.test(field.title) ? (email ? "email" : "name") : "off"}
            onChange={(e) => onChange({ values: [e.target.value] })} className={selectClass}
          />
        ) : (
          <textarea
            id={name} rows={3} value={text} maxLength={5000} {...described}
            onChange={(e) => onChange({ values: [e.target.value] })}
            className="w-full rounded-lg border border-line px-3 py-2.5 text-base focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
          />
        )}
        {message}
      </div>
    );
  }

  if (field.kind === "dropdown") {
    return (
      <div data-field={field.id}>
        <label htmlFor={name} className="mb-1.5 block"><Legend field={field} /></label>
        <select id={name} value={text} {...described} onChange={(e) => onChange({ values: e.target.value ? [e.target.value] : [] })} className={selectClass}>
          <option value="">Choose</option>
          {field.options.map((o) => <option key={o}>{o}</option>)}
        </select>
        {message}
      </div>
    );
  }

  const many = field.kind === "checkboxes";
  const scale = field.kind === "scale";
  const pick = (o: string, on: boolean) =>
    onChange(many ? { ...value, values: on ? [...value.values, o] : value.values.filter((v) => v !== o) } : { values: [o] });
  const box = "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border-2 border-line bg-white font-bold transition-colors has-[:checked]:border-brand has-[:checked]:text-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

  return (
    <fieldset data-field={field.id} {...described}>
      <legend className="mb-2"><Legend field={field} /></legend>
      {scale ? (
        <>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
            {field.options.map((o) => (
              <label key={o} className={`${box} justify-center has-[:checked]:bg-brand has-[:checked]:text-white`}>
                <input type="radio" name={name} checked={value.values.includes(o)} onChange={() => pick(o, true)} className="sr-only" />
                {o}
              </label>
            ))}
          </div>
          {(field.ends[0] || field.ends[1]) && (
            <div className="mt-2 flex justify-between gap-6 text-base"><span>{field.ends[0]}</span><span className="text-right">{field.ends[1]}</span></div>
          )}
        </>
      ) : (
        <div className={`grid gap-2 ${field.options.every((o) => o.length < 26) ? "sm:grid-cols-2" : ""}`}>
          {field.options.map((o) => (
            <label key={o} className={`${box} px-4 py-2.5`}>
              <input
                type={many ? "checkbox" : "radio"} name={name} checked={value.values.includes(o)}
                onChange={(e) => pick(o, e.target.checked)} className="h-5 w-5 shrink-0 accent-[rgb(var(--brand))]"
              />
              {o}
            </label>
          ))}
          {field.hasOther && (
            <label className={`${box} px-4 py-2.5`}>
              <input
                type={many ? "checkbox" : "radio"} name={name} checked={value.other !== undefined}
                onChange={(e) => onChange(many ? { ...value, other: e.target.checked ? "" : undefined } : { values: [], other: "" })}
                className="h-5 w-5 shrink-0 accent-[rgb(var(--brand))]"
              />
              Other
            </label>
          )}
        </div>
      )}
      {value.other !== undefined && (
        <div className="mt-3">
          <Field label="Please say more" value={value.other} maxLength={500} onChange={(other) => onChange({ ...value, other })} />
        </div>
      )}
      {message}
    </fieldset>
  );
}

/**
 * A Google Form's own questions in our design. `known` holds answers we already
 * have: those questions aren't asked, but are still sent.
 */
export function GoogleFormFields({ view, initial = {}, known = {}, submitLabel, busyLabel, onSubmit, footer, bar = true, onBar }: {
  view: FormView; initial?: FormAnswers; known?: FormAnswers; submitLabel: string; busyLabel: string;
  onSubmit: (answers: FormAnswers) => Promise<void>; footer?: (failed: boolean) => React.ReactNode;
  /** Once everything required is answered, the submit button moves to a bar along the bottom. */ bar?: boolean;
  onBar?: (showing: boolean) => void;
}) {
  const [answers, setAnswers] = useState<FormAnswers>(initial);
  const [wrong, setWrong] = useState<{ id: string; message: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  const reached = useReached(form);
  const showBar = bar && reached && !error && !wrong && !checkAnswers(view, { ...answers, ...known });
  useEffect(() => {
    onBar?.(showBar);
    return () => onBar?.(false);
  }, [showBar, onBar]);

  // Take the person to the question that needs fixing.
  useEffect(() => {
    if (!wrong) return;
    const box = form.current?.querySelector<HTMLElement>(`[data-field="${wrong.id}"]`);
    box?.scrollIntoView({ block: "center" });
    box?.querySelector<HTMLElement>("input, textarea, select")?.focus({ preventScroll: true });
  }, [wrong]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const all = { ...answers, ...known };
    const problem = checkAnswers(view, all);
    setWrong(problem);
    setError("");
    if (problem) return;
    setBusy(true);
    try {
      await onSubmit(all);
    } catch (err) {
      if (err instanceof ApiError && err.field) setWrong({ id: err.field, message: err.message });
      else setError(err instanceof Error ? err.message : "Couldn't send. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form ref={form} id={formId} onSubmit={submit} noValidate className="space-y-8">
      {view.fields.filter((f) => !known[f.id]).map((f) =>
        f.kind === "heading" ? (
          <div key={f.id}>
            <h3 className="text-xl font-black text-brand">{f.title}</h3>
            {f.description && <p className="mt-2 whitespace-pre-line">{f.description}</p>}
          </div>
        ) : (
          <Question
            key={f.id} field={f} value={answers[f.id] ?? EMPTY} error={wrong?.id === f.id ? wrong.message : undefined}
            onChange={(v) => {
              setAnswers((old) => ({ ...old, [f.id]: v }));
              if (wrong?.id === f.id) setWrong(null);
            }}
          />
        ))}
      <FormError>{error}</FormError>
      <BrandButton type="submit" disabled={busy} className={`w-full sm:w-auto ${showBar ? "invisible" : ""}`}>{busy ? busyLabel : submitLabel}</BrandButton>
      <NextBar show={showBar} status="All required questions are done">
        <button type="submit" form={formId} disabled={busy} className={nextButton} data-testid="button-submit-bar">{busy ? busyLabel : submitLabel}</button>
      </NextBar>
      {footer?.(Boolean(error))}
    </form>
  );
}

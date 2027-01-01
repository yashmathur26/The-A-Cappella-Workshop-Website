/** A Google Form's questions, as our own pages show them. Read live by server/google-forms.ts. */
export type FormField = {
  id: string;
  title: string;
  description: string;
  kind: "short" | "long" | "choice" | "dropdown" | "checkboxes" | "scale" | "heading";
  required: boolean;
  options: string[];
  hasOther: boolean;
  /** Words at each end of a scale. */
  ends: [string, string];
};

export type FormView = {
  title: string;
  description: string;
  fields: FormField[];
  /** Text after the last question. */
  closing: string;
  /** False when a question is a kind we can't show, like a grid. */
  drawable: boolean;
  /** Drawable, and Google will take answers sent from our pages. */
  supported: boolean;
  /** Changes when the questions do. */
  version: string;
};

/** Keyed by field id. `other` is the text typed next to "Other". */
export type FormAnswers = Record<string, { values: string[]; other?: string }>;

export type FormLocation = "lexington" | "newton-wellesley" | "wayland";

/** Each location's registration Google Form (public links). Swap these for a new summer. */
export const REGISTRATION_FORMS: Record<FormLocation, string> = {
  lexington: "https://docs.google.com/forms/d/e/1FAIpQLSdHXYEXmGe39_L3Uq8f-T0653oFF2DEGLQMBDgN0vDC4ox1hA/viewform?embedded=true",
  "newton-wellesley": "https://docs.google.com/forms/d/e/1FAIpQLSeeFLDB-7tkzrLEABkk95VEIroB16XghwyVwb0evzuJRQ_Z9A/viewform?embedded=true",
  wayland: "https://docs.google.com/forms/d/e/1FAIpQLSe1HvEQUQ_4GeQWN66aWNvZ2PoHV2ZwFTBqm8h5EUsN-bxzEQ/viewform?embedded=true",
};

/** The questions the site itself needs to recognise, by their wording. */
export const findField = (view: FormView, what: "parentEmail" | "parentName" | "studentName" | "weeks" | "plan") =>
  view.fields.find((f) => ({
    parentEmail: /parent.*email/i, parentName: /parent.*name/i, studentName: /^student name/i,
    weeks: /what date.*register/i, plan: /^payment plan/i,
  })[what].test(f.title));

/** The heading each question sits under. */
export function headings(view: FormView): Record<string, string> {
  const under: Record<string, string> = {};
  let now = "";
  for (const f of view.fields) {
    if (f.kind === "heading") now = f.title;
    else under[f.id] = now;
  }
  return under;
}

/** The question asking for the student's own name. A bare "Name" only counts before any heading, so it's never an emergency contact's. */
export function studentNameField(view: FormView): FormField | undefined {
  const under = headings(view);
  const text = view.fields.filter((f) => f.kind === "short" || f.kind === "long");
  return text.find((f) => /^(student|camper|child)('?s)?( full| first and last)? name\b/i.test(f.title))
    ?? text.find((f) => /^(your |full )?name\W*$/i.test(f.title) && !under[f.id]);
}

/** First thing wrong with a set of answers, or null. */
export function checkAnswers(view: FormView, answers: FormAnswers): { id: string; message: string } | null {
  // Only when signing up. The other forms fill in the name we already have.
  const student = findField(view, "weeks") && findField(view, "studentName");
  for (const f of view.fields) {
    if (f.kind === "heading") continue;
    const a = answers[f.id];
    const values = (a?.values ?? []).filter((v) => v.trim());
    const other = f.hasOther ? a?.other : undefined;
    const bad = (message: string) => ({ id: f.id, message });
    if (f.required && !values.length && other === undefined) return bad("Please answer this question");
    if (other !== undefined && !other.trim()) return bad("Please fill in \"Other\"");
    if (values.length + (other !== undefined ? 1 : 0) > 1 && f.kind !== "checkboxes") return bad("Choose one answer");
    if ([...values, other ?? ""].some((v) => v.length > 5000)) return bad("That answer is too long");
    if (f.options.length && values.some((v) => !f.options.includes(v))) return bad("Please choose from the list");
    if (f === student && values.length && values[0].trim().split(/\s+/).filter((w) => /[a-z\u00C0-\uFFFF]/i.test(w)).length < 2) return bad("Please enter the student's first and last name");
    if (f.kind === "short" && /\bemail\b/i.test(f.title) && values.length && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values[0].trim())) return bad("Enter a valid email address");
  }
  return null;
}

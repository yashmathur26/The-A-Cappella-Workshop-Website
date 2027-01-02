import { properName } from "@shared/names";
import { createHash } from "crypto";
import { checkAnswers, findField, headings, REGISTRATION_FORMS, studentNameField, type FormAnswers, type FormField, type FormLocation, type FormView } from "@shared/google-form";
import { isShown } from "@shared/site-settings";
import { formLinks } from "./site-settings";
import { FORM_TITLES, SHIRT_FIELD, SHIRT_SIZES, type CampForm, type HealthAnswers } from "@shared/parent-forms";

/**
 * Shows Google Forms in our own design and sends the answers back into them,
 * so they show up in the form's responses and linked Sheet like any other.
 *
 * Questions are read from the live form, so editing it, or changing its link
 * on the admin page, changes our page too. Google has no official API for
 * sending: we post to the address the form's own page posts to. So the form
 * must be open to anyone (no Google sign-in, no file upload, no "limit to 1
 * response").
 */

export const healthUrl = (season?: number) => formLinks(season).health || undefined;
/** The questionnaire, or a form camp added. */
export const otherFormUrl = (name: string, season?: number) =>
  (name === "questionnaire" ? formLinks(season).questionnaire : formLinks(season).extra.find((f) => f.id === name)?.url) || undefined;

/** What families are asked for after signing up, the ones they must do first. Each only once its Google Form is set. */
export const campForms = (season?: number): CampForm[] => [
  ...(healthUrl(season) ? [{ name: "health" as const, title: FORM_TITLES.health, optional: false }] : []),
  ...(otherFormUrl("questionnaire", season) ? [{ name: "questionnaire" as const, title: FORM_TITLES.questionnaire, optional: true }] : []),
  ...formLinks(season).extra.map((f) => ({ name: f.id as `x-${string}`, title: f.title, optional: !f.required })),
].sort((a, b) => Number(a.optional) - Number(b.optional));

const isGoogleForm = (url: string) => /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/.test(url);

async function openForm(url: string): Promise<{ formId: string; html: string }> {
  if (!isGoogleForm(url)) throw new Error("the address set is not a Google Form");
  const page = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!page.ok) throw new Error(`could not open the form (HTTP ${page.status})`);
  const formId = page.url.match(/\/forms\/d\/e\/([\w-]+)/)?.[1];
  if (!formId) throw new Error("use the form's Send link, not its edit link");
  return { formId, html: await page.text() };
}

async function postForm(formId: string, body: URLSearchParams): Promise<void> {
  const res = await fetch(`https://docs.google.com/forms/d/e/${formId}/formResponse`, {
    method: "POST", body, signal: AbortSignal.timeout(8000),
  });
  const html = await res.text();
  // A rejected submission shows the questions again; the thank-you page doesn't.
  if (!res.ok || /name="entry\.\d+/.test(html)) throw new Error(`Google rejected the submission (HTTP ${res.status})`);
}

export const isFormLocation = (s: string): s is FormLocation => Object.prototype.hasOwnProperty.call(REGISTRATION_FORMS, s);
export const registrationFormUrl = (location: FormLocation) => (isShown(location) && formLinks()[location]) || undefined;

/**
 * Google puts a reCAPTCHA on forms that email people a copy of their response,
 * and only its own page can pass that. Fix: form Settings > Responses > Send
 * responders a copy of their response > Off.
 */
const hasCaptcha = (html: string) => html.includes("recaptcha/api.js");
const CAPTCHA = 'this form has a reCAPTCHA: turn off "Send responders a copy of their response" in its settings';

const KINDS: Record<number, FormField["kind"]> = { 0: "short", 1: "long", 2: "choice", 3: "dropdown", 4: "checkboxes", 5: "scale" };

type ServerView = FormView & { pages: number; cantDraw: string[] };

export function viewForm(html: string): ServerView {
  const match = html.match(/FB_PUBLIC_LOAD_DATA_ = (\[[\s\S]*?\]);\s*<\/script>/);
  if (!match) throw new Error("form is closed, or needs a Google sign-in");
  const form = JSON.parse(match[1])?.[1];
  const fields: FormField[] = [];
  let pages = 1;
  const cantDraw: string[] = [];
  for (const [itemId, title, description, type, inputs] of (form?.[1] ?? []) as any[]) {
    const base = { title: String(title ?? "").trim(), description: String(description ?? "").trim() };
    if (type === 8) pages++;
    if (type === 6 || type === 8) {
      fields.push({ ...base, id: `h${itemId}`, kind: "heading", required: false, options: [], hasOther: false, ends: ["", ""] });
      continue;
    }
    if (type === 11 || type === 12) continue; // picture or video
    const kind = KINDS[type];
    const [id, options, required, ends] = inputs?.[0] ?? [];
    const choices: any[] = Array.isArray(options) ? options : [];
    // Grids, dates and uploads, or answers that jump to another page.
    if (!kind || inputs.length !== 1 || choices.some((o) => o?.[2] != null)) {
      cantDraw.push(base.title || "Untitled question");
      continue;
    }
    fields.push({
      ...base, id: String(id), kind, required: Boolean(required),
      options: choices.filter((o) => !o?.[4]).map((o) => String(o?.[0] ?? "")).filter(Boolean),
      hasOther: choices.some((o) => o?.[4]),
      ends: [String(ends?.[0] ?? ""), String(ends?.[1] ?? "")],
    });
  }
  const last = fields.map((f) => f.kind !== "heading").lastIndexOf(true);
  const closing = fields.splice(last + 1).map((f) => f.description || f.title).join("\n");
  return {
    title: String(form?.[8] ?? ""), description: String(form?.[0] ?? "").trim(), fields, closing, pages, cantDraw,
    drawable: !cantDraw.length, supported: !cantDraw.length && !hasCaptcha(html),
    version: createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 16),
  };
}

export function answersToSubmission(view: ServerView, answers: FormAnswers, email: string): URLSearchParams {
  const body = new URLSearchParams({ fvv: "1", pageHistory: Array.from({ length: view.pages }, (_, i) => i).join(",") });
  if (email) body.set("emailAddress", email);
  for (const f of view.fields) {
    const a = answers[f.id];
    if (!a || f.kind === "heading") continue;
    for (const v of a.values) if (v.trim()) body.append(`entry.${f.id}`, f.options.length ? v : v.trim());
    if (f.hasOther && a.other?.trim()) {
      body.append(`entry.${f.id}`, "__other_option__");
      body.set(`entry.${f.id}.other_option_response`, a.other.trim());
    }
  }
  return body;
}

type Loaded = { at: number; formId: string; view: ServerView };
const cache = new Map<string, Loaded>();

export async function loadForm(url: string, maxAgeMs = 5 * 60_000): Promise<Loaded> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit;
  let page: Awaited<ReturnType<typeof openForm>>;
  try {
    page = await openForm(url);
  } catch (err) {
    if (hit) return hit; // Google can't be reached: the last copy is better than nothing
    throw err;
  }
  const { formId, html } = page;
  const loaded = { at: Date.now(), formId, view: viewForm(html) };
  cache.set(url, loaded);
  return loaded;
}

/** Someone's answers don't fit the form: show them why. Anything else thrown is ours or Google's fault. */
export class AnswerError extends Error {
  constructor(message: string, readonly field: string) { super(message); }
}

export async function submitAnswers(url: string, answers: FormAnswers, emailFor: (view: FormView) => string): Promise<void> {
  const { formId, view } = await loadForm(url, 30_000); // recent, in case a question just changed
  if (!view.supported) throw new Error("this form has question types we can't send");
  const wrong = checkAnswers(view, answers);
  if (wrong) throw new AnswerError(wrong.message, wrong.id);
  // When signing up, so the sheet, the emails and the website all have it the same way.
  const student = findField(view, "weeks") && findField(view, "studentName");
  const typed = student && answers[student.id];
  const tidy = typed ? { ...answers, [student.id]: { ...typed, values: typed.values.map(properName) } } : answers;
  await postForm(formId, answersToSubmission(view, tidy, emailFor(view)));
}

// --- The health form: kept on the site as well, and parents can change it later ---

export class FormChangedError extends Error {}

/** The health form as parents see it: the Google Form's questions, plus T-shirt size if it doesn't ask. */
export function healthView(view: FormView): FormView {
  if (view.fields.some((f) => /t-?\s?shirt/i.test(f.title))) return view;
  const shirt: FormField = {
    id: SHIRT_FIELD, title: "T-shirt size", description: "", kind: "dropdown", required: true, options: SHIRT_SIZES, hasOther: false, ends: ["", ""],
  };
  return { ...view, fields: [...view.fields, shirt] };
}

/** Check a parent's answers and pair them with the questions. `version` is the form they were looking at. */
export async function readHealthAnswers(url: string, answers: FormAnswers, version: unknown): Promise<HealthAnswers> {
  const raw = (await loadForm(url, 30_000)).view;
  if (!raw.drawable) throw new Error("this form has question types we can't show");
  // They may be signing a waiver, so never record it against words they didn't see.
  if (version !== raw.version) throw new FormChangedError("Camp just changed this form. Please check it over and submit it again.");
  const view = healthView(raw);
  const wrong = checkAnswers(view, answers);
  if (wrong) throw new AnswerError(wrong.message, wrong.id);
  const under = headings(view);
  return {
    submittedAt: new Date().toISOString(),
    answers: view.fields.filter((f) => f.kind !== "heading").map((f) => ({
      id: f.id, title: f.title, under: under[f.id],
      values: (answers[f.id]?.values ?? []).filter((v) => v.trim()),
      ...(f.hasOther && answers[f.id]?.other ? { other: answers[f.id].other } : {}),
    })),
  };
}

/** Throws, with a message free of personal details, if Google doesn't accept it. */
export async function sendHealthToGoogle(health: HealthAnswers, parentEmail: string, season: number): Promise<void> {
  const url = healthUrl(season);
  if (!url) throw new Error("no Google Form is set");
  const { formId, view } = await loadForm(url, 30_000);
  if (!view.drawable) throw new Error("this form has question types we can't send");
  if (!view.supported) throw new Error(CAPTCHA);
  const under = headings(view);
  const answers: FormAnswers = {};
  for (const { id, title, under: heading, values, other } of health.answers) {
    if (id === SHIRT_FIELD) continue; // ours, not the form's
    const now = view.fields.find((f) => f.id === id);
    if (!now || now.title !== title || under[id] !== heading) throw new Error("the form's questions changed after this parent filled it in, so they need to submit it again");
    answers[id] = { values, other };
  }
  const wrong = checkAnswers(view, answers);
  if (wrong) throw new Error("the form changed after this parent filled it in, so they need to submit it again");
  await postForm(formId, answersToSubmission(view, answers, parentEmail));
}

/** For the admin page: what's wrong with a form link, in plain words, or null. Sends nothing. */
export async function formProblem(url: string, which: string): Promise<string | null> {
  try {
    const { html } = await openForm(url);
    const view = viewForm(html);
    const registration = isFormLocation(which);
    if (view.cantDraw.length) {
      const names = view.cantDraw.map((t) => `"${t.slice(0, 60)}"`).join(", ");
      return `The website can't show this kind of question: ${names}. ${registration ? "Until it's changed, families will see the Google Form itself." : "Until it's changed, families can't fill this form in on the website."} Use short answer, paragraph, multiple choice, checkboxes, dropdown or linear scale, with no jumping between sections.`;
    }
    if (registration && !(findField(view, "parentEmail") && findField(view, "studentName"))) {
      return 'This form needs a question that starts with "Student name" and one called "Parent/guardian email", so the website knows who is signing up. Until then families will see the Google Form itself.';
    }
    if (hasCaptcha(html)) return 'In this form\'s settings, under Responses, turn off "Send responders a copy of their response". Until then the website can\'t send answers to it.';
    if (which === "extra" && !studentNameField(view)) return 'This form doesn\'t ask for the student\'s name, so you won\'t know who each answer is about. Add a short answer question called "Student name". The website fills it in for them.';
    return null;
  } catch (err) {
    return `The website can't use this form: ${err instanceof Error ? err.message : String(err)}.`;
  }
}

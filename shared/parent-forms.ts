/** The camp forms a parent completes after registering. Their questions come from the Google Forms (server/google-forms.ts). */

/** T-shirt size is asked with the health form even when the Google Form leaves it out. */
export const SHIRT_FIELD = "shirt";
export const SHIRT_SIZES = [
  "Youth S", "Youth M", "Youth L", "Youth XL",
  "Adult S", "Adult M", "Adult L", "Adult XL",
];

/**
 * A finished health form, kept with the wording the parent saw and signed, so
 * later changes to the Google Form don't change what they agreed to.
 */
export type HealthAnswers = {
  submittedAt: string;
  answers: { id: string; title: string; under: string; values: string[]; other?: string }[];
};

/** It's kept in the `medical` column, which is older than this. */
export const healthOf = (row: { medical?: any } | null | undefined): HealthAnswers | null =>
  Array.isArray(row?.medical?.answers) ? row!.medical : null;

/** Each question and its answer. Repeated questions, like two "Name"s, say which heading they're under. */
export const healthFacts = (health: HealthAnswers | null | undefined): [string, string][] =>
  (health?.answers ?? []).map((a, _i, all) => {
    const title = a.title.length > 90 ? `${a.title.slice(0, 87).trim()}…` : a.title;
    const repeated = all.filter((b) => b.title === a.title).length > 1;
    return [repeated && a.under ? `${a.under}: ${title}` : title, [...a.values, ...(a.other ? [a.other] : [])].join(", ")];
  });

/** What a camper has to hand in. */
export type FormName = "health" | "questionnaire" | `x-${string}`;
/** A form asked for one summer. Optional ones are listed for families, but never counted as missing or chased in reminder emails. */
export type CampForm = { name: FormName; title: string; optional: boolean };
export const FORM_TITLES = {
  health: "Health and emergency form",
  questionnaire: "Student questionnaire",
};

type Done = Pick<DashboardCamper, "health" | "sent">;
export const isFormDone = (c: Done, form: FormName) => (form === "health" ? Boolean(c.health) : c.sent.includes(form));

/** Forms other than the health form that have gone to Google. The ones camp added are kept in the `media` column, by id. */
export const sentForms = (row: { questionnaire?: unknown; media?: any } | null | undefined): FormName[] => [
  ...(row?.questionnaire ? ["questionnaire" as const] : []),
  ...Object.keys(row?.media ?? {}).filter((k): k is `x-${string}` => k.startsWith("x-")),
];

/** The forms this camper still has to do. Optional ones aren't among them. */
export const formsLeft = (c: Done & Pick<DashboardCamper, "formsSeason">, forms: CampForm[]): CampForm[] =>
  c.formsSeason === null
    ? []
    : forms.filter((f) => !f.optional && !isFormDone(c, f.name));

export type DashboardEnrollment = {
  id: string;
  /** Same id /api/balance-checkout expects. */
  balanceItemId: string;
  weekId: string;
  weekLabel: string;
  locationName: string;
  season: number;
  isPast: boolean;
  fullPriceCents: number;
  paidCents: number;
  balanceDueCents: number;
  status: "deposit_paid" | "paid_in_full" | "cancelled";
};

export type DashboardCamper = {
  id: string;
  name: string;
  enrollments: DashboardEnrollment[];
  /** Set only while the camper has a week still to come. */
  formsSeason: number | null;
  health: HealthAnswers | null;
  /** The other forms they've sent. */
  sent: FormName[];
};

export type DashboardData = {
  parent: {
    email: string; name: string;
    /** Can sign in with Google. */
    google: boolean;
    /** Wants emails about unfinished forms and balances. */
    reminders: boolean;
  };
  campers: DashboardCamper[];
  /** The forms asked for this summer. */
  forms: CampForm[];
  /** True when Stripe couldn't be reached and saved figures are shown. */
  stale: boolean;
};

export type AuthSession = {
  /** False until Supabase is set up on the server; the account UI stays hidden. */
  configured: boolean;
  google: boolean;
  /** Localhost without Supabase: sample data only (server/preview-accounts.ts). */
  preview?: boolean;
  user: { email: string; name: string | null; isAdmin: boolean } | null;
};

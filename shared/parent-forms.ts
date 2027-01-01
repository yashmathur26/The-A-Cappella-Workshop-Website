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
export type FormName = "health" | "questionnaire";
export const FORM_TITLES: Record<FormName, string> = {
  health: "Health and emergency form",
  questionnaire: "Student questionnaire",
};

/** Nice to have: it's listed for families, but never counted as missing or chased in reminder emails. */
export const isOptional = (form: FormName) => form === "questionnaire";
export const isFormDone = (c: Pick<DashboardCamper, "health" | "questionnaireDone">, form: FormName) => (form === "health" ? Boolean(c.health) : c.questionnaireDone);

/** The forms this camper still has to do. Optional ones aren't among them. */
export const formsLeft = (c: Pick<DashboardCamper, "formsSeason" | "health" | "questionnaireDone">, names: FormName[]): FormName[] =>
  c.formsSeason === null
    ? []
    : names.filter((n) => !isOptional(n) && !isFormDone(c, n));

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
  questionnaireDone: boolean;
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
  formNames: FormName[];
  /** True when Stripe couldn't be reached and saved figures are shown. */
  stale: boolean;
};

export type AuthSession = {
  /** False until Supabase is set up on the server; the account UI stays hidden. */
  configured: boolean;
  google: boolean;
  /** Localhost without Supabase: sample data only (server/preview-accounts.ts). */
  preview?: boolean;
  /** `needsSetup`: email confirmed by code, but no password or Google chosen yet. */
  user: { email: string; name: string | null; isAdmin: boolean; needsSetup: boolean } | null;
};

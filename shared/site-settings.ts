import { z } from "zod";
import type { FormLocation } from "./google-form";
import { DEPOSIT_DOLLARS } from "./promo";

/**
 * What the admin page can change without code: weeks and prices, staff, the
 * gallery, extra FAQ questions and Google Form links. The values here are the
 * starting point; saved ones replace them (server/site-settings.ts loads them,
 * and the browser gets them with the page).
 */

export const LOCATIONS: { id: FormLocation; name: string; prefix: string }[] = [
  { id: "lexington", name: "Lexington", prefix: "lex" },
  { id: "newton-wellesley", name: "Newton", prefix: "nw" },
  { id: "wayland", name: "Wayland", prefix: "way" },
];

/**
 * Locations on the website and admin page right now. To bring Newton or Wayland
 * back, add "newton-wellesley" or "wayland" here; everything else is still in
 * place. Families who already signed up there can still see and pay their balance.
 */
const SHOWN: FormLocation[] = ["lexington"];
export const isShown = (location: FormLocation) => SHOWN.includes(location);
export const SHOWN_LOCATIONS = LOCATIONS.filter((l) => isShown(l.id));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((d) => !Number.isNaN(Date.parse(d)), "Choose a date");
const words = (label: string, max: number) => z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);

export const campWeekSchema = z.object({
  id: z.string().regex(/^(lex|nw|way)-[a-z0-9-]{1,30}$/),
  location: z.enum(["lexington", "newton-wellesley", "wayland"]),
  /** Shown instead of the dates while they aren't decided, like "Week 1". `start` and `end` are then only a guess, for putting weeks in order. */
  name: words("The name", 40).optional(),
  start: day,
  end: day,
  /** $0 is only for a week whose dates aren't decided. */
  price: z.number({ message: "Enter a price" }).min(0, "Enter a price").max(5000, "That price is too high"),
  venue: words("The place", 120),
  address: words("The address", 200),
  /** hidden: not on the website, but still on record for anyone who signed up. */
  status: z.enum(["open", "full", "hidden"]),
  /** The week closes by itself at this many sign-ups. Without it there's no limit. Not sent to visitors. */
  max: z.number({ message: "Enter a whole number for the most sign-ups" }).int("Enter a whole number for the most sign-ups").min(1, "The most sign-ups must be at least 1").max(1000, "That's too many sign-ups").optional(),
  /** Dates it had before, so older rows on the tracker sheet still match it. Kept by the server. */
  oldDates: z.array(z.object({ start: day, end: day })).max(20).optional(),
  /** What it was called before it had dates. Kept by the server, like oldDates. */
  oldName: z.string().max(40).optional(),
  /** The price is only for practice and nothing is charged. Set by the server in what pages see, never by the admin page. */
  pretend: z.literal(true).optional(),
}).refine((w) => w.price > DEPOSIT_DOLLARS || (w.price === 0 && Boolean(w.name)), { message: "The price must be more than the $150 deposit", path: ["price"] })
  .refine((w) => w.end >= w.start, { message: "The last day is before the first day", path: ["end"] })
  .refine((w) => Date.parse(w.end) - Date.parse(w.start) <= 13 * 86_400_000, { message: "A camp week can't be longer than two weeks", path: ["end"] });
export type CampWeekSetting = z.infer<typeof campWeekSchema>;

export const campsSchema = z.object({
  /** The summer the website is about. Only its weeks are shown. */
  year: z.number().int().min(2026).max(2100),
  /** False shows "coming soon" everywhere and nobody can register. */
  open: z.boolean(),
  /** $0 weeks act like $500 ones, deposit and balance included, but checkout stays free. */
  practice: z.boolean().optional(),
  weeks: z.array(campWeekSchema).max(300),
}).refine((c) => new Set(c.weeks.map((w) => w.id)).size === c.weeks.length, "Two weeks have the same dates and location");
export type CampsSetting = z.infer<typeof campsSchema>;

/** `photo` is an uploaded picture; `key` is one that came with the website. */
const person = z.object({ name: words("The name", 80), key: z.string().max(60).optional(), photo: z.string().max(500).optional() });
export const staffSchema = z.array(z.object({
  title: words("The title", 60), dates: z.string().trim().max(80), venue: z.string().trim().max(120),
  teachers: z.array(person).max(60), tas: z.array(person).max(60),
})).max(40);
export type StaffSetting = z.infer<typeof staffSchema>;
export type StaffPerson = z.infer<typeof person>;

export const gallerySchema = z.object({
  photos: z.array(z.object({ key: z.string().max(60).optional(), photo: z.string().max(500).optional(), alt: z.string().trim().max(200) })).max(120),
  videos: z.array(z.object({
    title: words("The title", 120), description: z.string().trim().max(300),
    url: z.string().trim().max(300).refine((u) => !u || /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts\/)|youtu\.be\/)/.test(u), "Use a YouTube link"),
  })).max(40),
});
export type GallerySetting = z.infer<typeof gallerySchema>;

export const faqSchema = z.array(z.object({ question: words("The question", 200), answer: words("The answer", 4000) })).max(60);
export type FaqSetting = z.infer<typeof faqSchema>;

const formLink = z.string().trim().max(400).refine((u) => /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/.test(u), "Use a Google Form link");
const blank = z.literal("");
/** A form camp added itself, filled in on the account page after signing up. */
export const extraFormSchema = z.object({
  id: z.string().regex(/^x-[a-z0-9]{6,12}$/),
  title: words("The name", 80),
  url: formLink,
  /** Counted as missing until it's done, and reminder emails ask for it. */
  required: z.boolean(),
});
export type ExtraForm = z.infer<typeof extraFormSchema>;
export const MAX_EXTRA_FORMS = 10;
/** One summer's links. Blank until they've been added. */
const summerLinksSchema = z.object({
  lexington: formLink.or(blank), "newton-wellesley": formLink.or(blank), wayland: formLink.or(blank),
  health: formLink.or(blank), questionnaire: formLink.or(blank),
  extra: z.array(extraFormSchema).max(MAX_EXTRA_FORMS, `You can add up to ${MAX_EXTRA_FORMS} forms`)
    .refine((x) => new Set(x.map((f) => f.id)).size === x.length, "That form is already on the list").default([]),
  tracker: z.string().trim().max(400).refine((u) => /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}/.test(u), "Use a Google Sheets link").or(blank),
});
export type SummerLinks = z.infer<typeof summerLinksSchema>;
export const NO_LINKS: SummerLinks = { lexington: "", "newton-wellesley": "", wayland: "", health: "", questionnaire: "", extra: [], tracker: "" };
/** By year, so one summer's answers and payments never land with another's. */
export const formsSchema = z.record(z.string().regex(/^20\d{2}$/), summerLinksSchema);
export type FormsSetting = z.infer<typeof formsSchema>;

const TEMPLE = { venue: "Temple Emunah", address: "9 Piper Rd, Lexington, MA 02421" };
const FOLLEN = { venue: "Follen Church", address: "755 Massachusetts Avenue, Lexington, MA 02420" };
const week = (id: string, location: FormLocation, start: string, end: string, price: number, place: typeof TEMPLE, status: CampWeekSetting["status"] = "open"): CampWeekSetting =>
  ({ id, location, start, end, price, ...place, status });

export const DEFAULT_CAMPS: CampsSetting = {
  year: 2027,
  open: false,
  weeks: [
    week("lex-wk1", "lexington", "2026-07-27", "2026-07-31", 500, TEMPLE),
    week("lex-wk2", "lexington", "2026-08-03", "2026-08-07", 500, FOLLEN, "full"),
    week("lex-wk3", "lexington", "2026-08-10", "2026-08-14", 500, TEMPLE),
    week("lex-wk4", "lexington", "2026-08-17", "2026-08-21", 500, TEMPLE),
    week("lex-wk5", "lexington", "2026-08-24", "2026-08-28", 500, FOLLEN),
    week("nw-wk2", "newton-wellesley", "2026-08-17", "2026-08-21", 600, { venue: "Hebrew College", address: "1860 Washington St, Newton, MA 02466" }),
    week("way-wk1", "wayland", "2026-08-03", "2026-08-07", 600, { venue: "Wayland Location", address: "141 Boston Post Rd, Wayland, MA 01778" }),
  ],
};
/** Ids from before each location had its own. Kept so old payments still have a week. */
const OLD_WEEKS = [
  week("wk1", "lexington", "2026-06-22", "2026-06-26", 500, TEMPLE, "hidden"),
  week("wk2", "lexington", "2026-07-27", "2026-07-31", 500, TEMPLE, "hidden"),
  week("wk3", "lexington", "2026-08-03", "2026-08-07", 500, FOLLEN, "hidden"),
  week("wk4", "lexington", "2026-08-10", "2026-08-14", 500, TEMPLE, "hidden"),
  week("wk5", "lexington", "2026-08-17", "2026-08-21", 500, TEMPLE, "hidden"),
];

/** Sent to every visitor, so nothing private belongs here. Null means "as the website came". */
export type PublicSettings = { camps: CampsSetting; staff: StaffSetting | null; gallery: GallerySetting | null; faq: FaqSetting; forms: Record<string, Pick<SummerLinks, FormLocation>> | null };
export const settings: PublicSettings = { camps: DEFAULT_CAMPS, staff: null, gallery: null, faq: [], forms: null };
export const applySettings = (next: Partial<PublicSettings>) => { Object.assign(settings, next); };

/**
 * Localhost: until registration is opened from the admin page, act as if it's
 * June 2026 so signing up can be tested on last summer's weeks. Never on in the
 * live site.
 */
let isDev = false;
export const setDevSeason = (on: boolean) => { isDev = on; };
export const isTestSeason = () => isDev && !settings.camps.open;
export const campYear = () => (isTestSeason() ? 2026 : settings.camps.year);
export const isRegistrationOpen = () => isTestSeason() || settings.camps.open;

/** Today in Massachusetts, as YYYY-MM-DD, wherever this runs. */
export const campToday = () => (isTestSeason() ? "2026-06-15" : new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }));

export const findWeek = (id: string): CampWeekSetting | undefined =>
  settings.camps.weeks.find((w) => w.id === id) ?? DEFAULT_CAMPS.weeks.find((w) => w.id === id) ?? OLD_WEEKS.find((w) => w.id === id);
/** Weeks the website shows for a location this summer, in date order. */
export const weeksFor = (location: FormLocation) =>
  settings.camps.weeks.filter((w) => isShown(location) && w.location === location && w.status !== "hidden" && Number(w.start.slice(0, 4)) === campYear())
    .sort((a, b) => a.start.localeCompare(b.start));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Locations with weeks this summer but no registration form yet. Nobody could sign up there. */
export const locationsWithoutForm = (camps: CampsSetting, forms: FormsSetting) =>
  SHOWN_LOCATIONS.filter((l) => !forms[camps.year]?.[l.id] && camps.weeks.some((w) => w.location === l.id && w.status !== "hidden" && Number(w.start.slice(0, 4)) === camps.year));

/** "August 3–7, 2026" or "June 29–July 3, 2026", or its name while it has no dates. */
export function weekLabel({ start, end, name }: { start: string; end: string; name?: string }): string {
  if (name) return name;
  const [year, m1, d1] = start.split("-").map(Number);
  const [, m2, d2] = end.split("-").map(Number);
  return `${MONTHS[m1 - 1]} ${d1}–${m1 === m2 ? "" : `${MONTHS[m2 - 1]} `}${d2}, ${year}`;
}

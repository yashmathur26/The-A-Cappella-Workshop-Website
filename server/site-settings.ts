import { z } from "zod";
import { REGISTRATION_FORMS } from "@shared/google-form";
import { promoCodeSchema, type PromoCode } from "@shared/promo";
import {
  applySettings, campsSchema, campYear, NO_LINKS, DEFAULT_CAMPS, faqSchema, formsSchema, gallerySchema, settings, staffSchema,
  type CampsSetting, type FaqSetting, type FormsSetting, type GallerySetting, type PublicSettings, type StaffSetting, type SummerLinks,
} from "@shared/site-settings";
import { DEFAULT_CODES } from "./default-codes";
import { dbAsServer, hasSupabaseKeys } from "./supabase";
import { withTestPrices } from "./test-checkout";

const codesSchema = z.array(promoCodeSchema).max(2000).refine((c) => new Set(c.map((x) => x.code)).size === c.length, "That code is already on the list");

export const SETTING_SCHEMAS = { camps: campsSchema, codes: codesSchema, forms: formsSchema, staff: staffSchema, gallery: gallerySchema, faq: faqSchema };
export type SettingKey = keyof typeof SETTING_SCHEMAS;
export const isSettingKey = (k: string): k is SettingKey => Object.prototype.hasOwnProperty.call(SETTING_SCHEMAS, k);

type All = { camps: CampsSetting; codes: PromoCode[]; forms: FormsSetting; staff: StaffSetting | null; gallery: GallerySetting | null; faq: FaqSetting };

const DEFAULT_TRACKER = "https://docs.google.com/spreadsheets/d/14ee96lzwrkmd_iskoMBjFR9aesHUfyeHeq3tC1WKjuQ/export?format=csv&gid=914273778";
const defaults = (): All => ({
  camps: DEFAULT_CAMPS, codes: DEFAULT_CODES, staff: null, gallery: null, faq: [],
  // The links from before the admin page are all last summer's.
  forms: {
    2026: {
      ...REGISTRATION_FORMS,
      wayland: process.env.VITE_WAYLAND_FORM_EMBED_URL?.trim() || REGISTRATION_FORMS.wayland,
      health: process.env.GOOGLE_FORM_HEALTH_URL?.trim() || "",
      questionnaire: process.env.GOOGLE_FORM_QUESTIONNAIRE_URL?.trim() || "",
      extra: [],
      tracker: process.env.TRACKER_SHEET_CSV_URL?.trim() || DEFAULT_TRACKER,
    },
  },
});

let current = defaults();
let versions: Partial<Record<SettingKey, string>> = {};
/** False until the saved settings have been read once; charging on guesses would be wrong. */
let loaded = !hasSupabaseKeys();
let checkedAt = 0;
let loading: Promise<void> | null = null;

/** Students with a spot in each week, kept up to date by week-counts.ts. */
let signups = new Map<string, number>();
export const maxFor = (weekId: string): number | null => current.camps.weeks.find((w) => w.id === weekId)?.max ?? null;
export const weeksWithMax = () => current.camps.weeks.filter((w) => w.max !== undefined && w.status === "open");

/** What visitors get: a week with no room left is full, and reopens if somebody drops out. */
const campsForVisitors = (): CampsSetting => withTestPrices({
  ...current.camps,
  weeks: current.camps.weeks.map(({ max, ...w }) => (max !== undefined && w.status === "open" && (signups.get(w.id) ?? 0) >= max ? { ...w, status: "full" as const } : w)),
});
export function setSignupCounts(counts: Map<string, number>) {
  signups = counts;
  applySettings({ camps: campsForVisitors() });
}

function use(rows: { key: string; value: unknown; updated_at: string }[]) {
  const next = defaults() as Record<string, unknown>;
  const seen: typeof versions = {};
  for (const row of rows) {
    if (!isSettingKey(row.key)) continue;
    seen[row.key] = row.updated_at;
    const parsed = SETTING_SCHEMAS[row.key].safeParse(row.value);
    if (parsed.success) next[row.key] = parsed.data;
    else {
      console.error(`[settings] saved ${row.key} can't be read: ${parsed.error.issues[0].message}`);
      next[row.key] = current[row.key];
    }
  }
  current = next as All;
  versions = seen;
  const { staff, gallery, faq, forms } = current;
  const registration = Object.fromEntries(Object.entries(forms).map(([year, f]) =>
    [year, { lexington: f.lexington, "newton-wellesley": f["newton-wellesley"], wayland: f.wayland }]));
  // Only what the pages use: `current`, which the admin page edits and saves, keeps the real prices.
  applySettings({ camps: campsForVisitors(), staff, gallery, faq, forms: registration });
}

const memory = new Map<string, { key: string; value: unknown; updated_at: string }>(); // while Supabase isn't connected

async function load() {
  if (!hasSupabaseKeys()) return use(Array.from(memory.values()));
  const { data, error } = await dbAsServer().from("site_settings").select("key, value, updated_at");
  // Before the admin script has been run there is nothing saved, so the starting values are right.
  if (error && !/schema cache|does not exist/i.test(error.message)) throw new Error(error.message);
  use(data ?? []);
  loaded = true;
}

/** Re-reads the saved settings if they're more than a few seconds old. Keeps the last good ones on an error. */
export async function freshSettings(maxAgeMs = 15_000): Promise<void> {
  if (Date.now() - checkedAt < maxAgeMs) return;
  loading ??= load()
    .catch((err) => console.warn("[settings] not refreshed:", err instanceof Error ? err.message : err))
    .finally(() => { checkedAt = Date.now(); loading = null; });
  await loading;
}

export const settingsLoaded = () => loaded;
export const promoCodes = () => current.codes;
export const allFormLinks = () => current.forms;
/** One summer's links: the one the website is about, unless a year is given. */
export const formLinks = (year: number = campYear()): SummerLinks => current.forms[year] ?? NO_LINKS;
export const publicSettings = (): PublicSettings => settings;
export const settingsForAdmin = () => Object.fromEntries(
  (Object.keys(SETTING_SCHEMAS) as SettingKey[]).map((key) => [key, { value: current[key], version: versions[key] ?? null }]),
);

export class SettingsConflict extends Error {}

/** `value` null goes back to how the website came. `version` is the one the admin was looking at, so two people can't overwrite each other without knowing. */
export async function saveSetting(key: SettingKey, value: unknown, version: string | null, by: string): Promise<void> {
  const updated_at = new Date().toISOString();
  if (!hasSupabaseKeys()) {
    if ((versions[key] ?? null) !== version) throw new SettingsConflict();
    if (value === null) memory.delete(key);
    else memory.set(key, { key, value, updated_at });
  } else {
    const table = dbAsServer().from("site_settings");
    const row = { value, updated_by: by, updated_at };
    const { data, error } = value === null
      ? await table.delete().eq("key", key).eq("updated_at", version ?? "").select("key")
      : version === null
      ? await table.insert({ key, ...row }).select("key")
      : await table.update(row).eq("key", key).eq("updated_at", version).select("key");
    if (error?.code === "23505") throw new SettingsConflict();
    if (error) throw new Error(error.message);
    if (!data.length) throw new SettingsConflict();
  }
  await loading;
  await load();
  checkedAt = Date.now();
}

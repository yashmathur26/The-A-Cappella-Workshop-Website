import { useState } from "react";
import type { PromoCode } from "@shared/promo";
import type { CampsSetting, FaqSetting, FormsSetting, GallerySetting, PublicSettings, StaffSetting } from "@shared/site-settings";
import { queryClient } from "@/lib/queryClient";
import { putSettings } from "@/lib/season";
import { api } from "@/lib/session";
import { useAdmin } from "./ui";

type Values = { camps: CampsSetting; codes: PromoCode[]; forms: FormsSetting; staff: StaffSetting | null; gallery: GallerySetting | null; faq: FaqSetting };
export type AllSettings = { [K in keyof Values]: { value: Values[K]; version: string | null } };

export const useSettings = () => useAdmin<AllSettings>("settings");

/** Every summer with a page, newest first. Next summer's appears each September. */
export function summers(camps: CampsSetting, forms: FormsSetting): number[] {
  const now = new Date();
  const next = now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear();
  const years = [camps.year, Math.max(next, 2026), ...camps.weeks.map((w) => Number(w.start.slice(0, 4))), ...Object.keys(forms).map(Number)];
  return Array.from(new Set(years)).sort((a, b) => b - a);
}

/** Saves one setting and puts it on the website straight away. */
export function useSave<K extends keyof Values>(key: K) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (value: Values[K] | null): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      const { version } = queryClient.getQueryData<AllSettings>(["/api/admin/settings"])![key];
      const saved = await api<{ all: AllSettings; public: PublicSettings }>("POST", `/api/admin/settings/${key}`, { value, version });
      queryClient.setQueryData(["/api/admin/settings"], saved.all);
      putSettings(saved.public);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { save, busy, error, setError };
}

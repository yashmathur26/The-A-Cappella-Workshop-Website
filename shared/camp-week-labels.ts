import { findWeek, LOCATIONS, weekLabel } from "./site-settings";

/** Week id → "August 3–7, 2026" */
export function getCampWeekLabel(weekId: string): string {
  const week = findWeek(weekId);
  return week ? weekLabel(week) : weekId;
}

export function getCampLocationName(weekId: string): string {
  const week = findWeek(weekId);
  return LOCATIONS.find((l) => (week ? l.id === week.location : weekId.startsWith(`${l.prefix}-`)))?.name ?? "Camp";
}

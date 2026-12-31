import { campToday, findWeek } from "./site-settings";

export type WeekStatus = 'upcoming' | 'in-progress' | 'past';

/**
 * Where a week sits relative to today in Massachusetts. Sign-ups close the
 * morning camp starts, so families can only buy weeks that are still ahead.
 */
export function getWeekStatus(weekId: string, today: string = campToday()): WeekStatus {
  const week = findWeek(weekId);
  if (!week) return 'upcoming';
  if (today > week.end) return 'past';
  return today >= week.start ? 'in-progress' : 'upcoming';
}

/** True once a week has started, i.e. it can no longer be signed up for. */
export const isWeekClosed = (weekId: string): boolean => getWeekStatus(weekId) !== 'upcoming';

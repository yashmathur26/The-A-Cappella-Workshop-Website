/** The season the public pages advertise. */
export const SEASON = "Summer 2027";

/**
 * Are this season's weeks and venues published? While false, the site shows
 * "coming soon" in place of every week list, address and map, and registration
 * can't be started.
 *
 * To open registration:
 *  1. Add the new weeks in `LocationContext.tsx`, `camp-weeks.ts` and
 *     `shared/camp-week-labels.ts`, using NEW ids. Past payments are looked up
 *     by the 2026 ids, so don't reuse them. Check `server/balance.ts`, `cart.ts`
 *     (EXTRA_WEEK_IDS) and FULL_WEEK_IDS too.
 *  2. Point the registration forms at this season's Google Forms.
 *  3. Set this to true and update the venues and their dates (home and FAQ).
 */
export const WEEKS_ANNOUNCED = false;

export const WEEKS_COMING_SOON = `${SEASON} weeks coming soon`;
export const LOCATIONS_COMING_SOON = `${SEASON} locations coming soon`;

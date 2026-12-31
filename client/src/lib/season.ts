import { applySettings, campYear, findWeek, isRegistrationOpen, setDevSeason, type PublicSettings } from "@shared/site-settings";

/** `npm run dev` uses last summer's weeks until registration is opened, so signing up can be tested. */
setDevSeason(import.meta.env.DEV);

/**
 * `npm run dev` also makes checkout free (see server/test-checkout.ts), so the
 * totals say so. Always false in the built site.
 */
export const FREE_CHECKOUT = import.meta.env.DEV;
export const FREE_CHECKOUT_NOTE = FREE_CHECKOUT ? "Free on this computer for testing. No card needed." : "Free while we're testing. No card needed.";
/** Nothing is charged for this week: everything on localhost, and practice weeks on the live site. */
export const isFreeWeek = (weekId: string) => FREE_CHECKOUT || findWeek(weekId)?.pretend === true;

// Set from the admin page's "Weeks & prices". Read these while drawing, not
// once when a file loads: the saved settings arrive after that.
/** The season the public pages advertise. */
export let SEASON: string;
/** Is registration open? While false, "coming soon" stands in for every week, address and map. */
export let WEEKS_ANNOUNCED: boolean;
export let WEEKS_COMING_SOON: string;
export let LOCATIONS_COMING_SOON: string;
/** False until the server has answered, so a cart isn't cleared on out-of-date weeks. */
export let settingsReady = false;

function update() {
  SEASON = `Summer ${campYear()}`;
  WEEKS_ANNOUNCED = isRegistrationOpen();
  WEEKS_COMING_SOON = `${SEASON} weeks coming soon`;
  LOCATIONS_COMING_SOON = `${SEASON} locations coming soon`;
}
update();

/** Put new settings into use everywhere on the page. */
export function putSettings(next: PublicSettings) {
  applySettings(next);
  settingsReady = true;
  update();
  window.dispatchEvent(new Event("settingsChanged"));
  window.dispatchEvent(new Event("cartUpdated"));
}

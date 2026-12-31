/**
 * Carries the registration contact details across the login step, which may
 * leave the site for Google. Kept for this browser tab only and deleted once
 * used. Never holds login tokens.
 */
const KEY = "registration-resume";
const GUEST_KEY = "guest-checkout";
const GUEST_EMAIL_KEY = "guest-email";

export type ResumeDetails = { parentEmail: string; childName: string; parentName: string };

function read(): ResumeDetails | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as ResumeDetails) : null;
  } catch {
    return null;
  }
}

export function goToLoginBeforePaying(details: ResumeDetails) {
  sessionStorage.setItem(KEY, JSON.stringify(details));
  const next = `${window.location.pathname}?resume=1`;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

/** Details waiting for the login step, without using them up. */
export const peekResumeDetails = read;

/** Guest is a choice for this browser tab, so it's only asked once. */
export function continueAsGuest(next: string) {
  sessionStorage.setItem(GUEST_KEY, "1");
  window.location.assign(next);
}
export const isGuestCheckout = () => sessionStorage.getItem(GUEST_KEY) === "1";
export const rememberGuestEmail = (email: string) => sessionStorage.setItem(GUEST_EMAIL_KEY, email);

/** Pages a visitor may continue to without an account. */
export const allowsGuest = (path: string) => /^\/((newton|wayland)\/)?(camp-registration|register)(\?|#|$)/.test(path);

export function takeResumeDetails(): ResumeDetails | null {
  if (new URLSearchParams(window.location.search).get("resume") !== "1") return null;
  window.history.replaceState({}, "", window.location.pathname);
  const details = read();
  sessionStorage.removeItem(KEY);
  return details;
}

/** The email a guest just paid with, to pre-fill the login page. */
export const guestEmail = () => sessionStorage.getItem(GUEST_EMAIL_KEY) ?? "";

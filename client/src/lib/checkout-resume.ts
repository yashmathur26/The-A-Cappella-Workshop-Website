/**
 * Carries the registration contact details across the login step, which may
 * leave the site for Google. Kept for this browser tab only and deleted once
 * used. Never holds login tokens.
 */
const KEY = "registration-resume";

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

/** The register page, in any location. */
export const isRegisterPage = (path: string) => /^\/((newton|wayland)\/)?(camp-registration|register)(\?|#|$)/.test(path);

export function takeResumeDetails(): ResumeDetails | null {
  if (new URLSearchParams(window.location.search).get("resume") !== "1") return null;
  window.history.replaceState({}, "", window.location.pathname);
  const details = read();
  sessionStorage.removeItem(KEY);
  return details;
}

const DEFAULT_NEXT = "/dashboard";

/**
 * Turn a user-supplied `next` value into a path on this site, or the fallback.
 * Blocks "https://evil.com", "//evil.com", "/\evil.com", and "/.//evil.com"
 * (which the URL parser normalises into "//evil.com").
 */
export function safeNextPath(next: unknown, fallback = DEFAULT_NEXT): string {
  if (typeof next !== "string" || next.length > 500) return fallback;
  if (!next.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, "http://site.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://site.invalid" || url.pathname.startsWith("//")) return fallback;
  // Never loop back into the sign-in machinery.
  if (/^\/(login|auth|api)(\/|$)/.test(url.pathname)) return fallback;
  return url.pathname + url.search + url.hash;
}

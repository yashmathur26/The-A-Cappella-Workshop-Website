import type { ProblemKind } from "@shared/admin";
import { ApiError } from "@/lib/session";

const sent = new Set<string>();
// Harmless, or caused by the visitor's own browser extensions.
const IGNORE = /ResizeObserver loop|^Script error\.?$|AbortError|The play\(\) request|Non-Error promise rejection/i;

/** Tell the admin page that something broke. Sends no form answers and no page address details. */
export function reportProblem(kind: Extract<ProblemKind, "page" | "connection">, error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const detail = error instanceof Error ? error.stack ?? "" : "";
  if (!message || IGNORE.test(message) || /(chrome|moz|safari-web)-extension:/.test(detail)) return;
  if (sent.has(message) || sent.size >= 5) return;
  sent.add(message);
  void fetch("/api/problems", {
    method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, message: message.slice(0, 500), detail: detail.slice(0, 3000), page: window.location.pathname }),
  }).catch(() => { /* nothing more we can do */ });
}

export function watchForProblems() {
  window.addEventListener("error", (e) => e.message && reportProblem("page", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => {
    if (!(e.reason instanceof ApiError)) reportProblem("page", e.reason); // the server logs its own errors
  });
}

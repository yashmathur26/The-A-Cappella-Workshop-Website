import { useQuery } from "@tanstack/react-query";
import type { AuthSession } from "@shared/parent-forms";

/** Who is logged in. Tokens live in HttpOnly cookies; the page only ever sees this summary. */
export function useSession() {
  return useQuery<AuthSession>({ queryKey: ["/api/auth/session"] });
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly field?: string) {
    super(message);
  }
}

/** JSON request that throws an ApiError carrying the server's own message. */
export async function api<T = any>(method: "GET" | "POST" | "PUT", url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      signal,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Couldn't connect. Check your internet and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || "Something went wrong. Please try again.", res.status, data.code, data.field);
  return data as T;
}

/** Forms waiting to be paid for, see saved-forms.ts. */
export const FORMS_KEY = "acappella-forms";

export async function logOut(everywhere = false) {
  await api("POST", "/api/auth/logout", { everywhere });
  localStorage.removeItem(FORMS_KEY); // the next person here may be somebody else
  window.location.assign("/");
}

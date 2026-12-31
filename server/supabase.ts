import "./env";
import type { Request, Response } from "express";
import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import ws from "ws";

const URL_ = process.env.SUPABASE_URL?.trim() ?? "";
/** "Publishable" key, or the legacy "anon" key. */
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
/** "Secret" key, or the legacy "service_role" key. Bypasses RLS: server only. */
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY?.trim() ?? "";

const isProduction = process.env.NODE_ENV === "production";
const realtime = { transport: ws as any }; // Node 20 has no built-in WebSocket
const stateless = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

export const cookieDefaults = {
  httpOnly: true,
  secure: isProduction,
  sameSite: "lax" as const,
  path: "/",
};

export function hasSupabaseKeys(): boolean {
  return Boolean(URL_ && PUBLISHABLE_KEY && SECRET_KEY);
}

/** Append (never replace) a cookie, so several can be set on one response. */
export function appendCookie(res: Response, name: string, value: string, maxAge: number) {
  res.append("Set-Cookie", serializeCookieHeader(name, value, { ...cookieDefaults, maxAge }));
}

/**
 * Supabase Auth for one request, with the session kept in HttpOnly cookies.
 *
 * Returns only `.auth`: this client may hold the secret key, so it must never
 * be used to read or write tables. Use dbAsParent() for that.
 */
export function authFor(req: Request, res: Response): SupabaseClient["auth"] {
  // Every call reaches Supabase from this server's IP, so its per-IP limits
  // would be shared by all parents. Forwarding the visitor's IP fixes that; it
  // needs a new-style secret key and the "IP address forwarding" setting.
  const ip = req.get("x-real-ip") || req.socket.remoteAddress || "";
  const forwardIp = SECRET_KEY.startsWith("sb_secret_") && ip;

  return createServerClient(URL_, forwardIp ? SECRET_KEY : PUBLISHABLE_KEY, {
    realtime,
    global: { headers: forwardIp ? { "sb-forwarded-for": ip } : {} },
    cookieOptions: cookieDefaults,
    cookies: {
      getAll: () =>
        parseCookieHeader(req.headers.cookie ?? "").map(({ name, value }) => ({ name, value: value ?? "" })),
      setAll: (cookies) => {
        if (res.headersSent) return;
        for (const { name, value, options } of cookies) {
          res.append("Set-Cookie", serializeCookieHeader(name, value, { ...options, ...cookieDefaults }));
        }
        res.set("Cache-Control", "private, no-store");
      },
    },
  }).auth;
}

/** Database access as the signed-in parent. Row-Level Security applies. */
export function dbAsParent(accessToken: string): SupabaseClient {
  return createClient(URL_, PUBLISHABLE_KEY, {
    auth: stateless,
    realtime,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

let serviceClient: SupabaseClient | null = null;
/** Bypasses RLS. Only for copying Stripe / tracker-sheet facts into the database. */
export function dbAsServer(): SupabaseClient {
  serviceClient ??= createClient(URL_, SECRET_KEY, { auth: stateless, realtime });
  return serviceClient;
}

let settings: { google: boolean; safe: boolean; at: number } | null = null;

/**
 * Are parent accounts usable? Off when the keys are missing, and also when
 * "Confirm email" is off in Supabase: balances are looked up by email, so an
 * unconfirmed address would let anyone sign up as someone else and see their
 * children's records.
 */
export async function accountsStatus(): Promise<{ configured: boolean; google: boolean }> {
  if (!hasSupabaseKeys()) return { configured: false, google: false };
  if (!settings || Date.now() - settings.at > 5 * 60_000) {
    try {
      const r = await fetch(`${URL_}/auth/v1/settings`, {
        headers: { apikey: PUBLISHABLE_KEY },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = (await r.json()) as { mailer_autoconfirm?: boolean; external?: { google?: boolean } };
      settings = { google: Boolean(body.external?.google), safe: body.mailer_autoconfirm === false, at: Date.now() };
      if (!settings.safe) {
        console.error('[auth] Parent accounts are disabled: turn on "Confirm email" in Supabase (Authentication > Sign In / Providers > Email).');
      }
    } catch (err) {
      console.error("[auth] could not read Supabase settings:", err instanceof Error ? err.message : err);
      // Keep the last known answer; with none, stay closed to sign-ins but
      // leave `configured` true so checkout doesn't silently skip the account.
      if (!settings) return { configured: true, google: false };
    }
  }
  return { configured: settings!.safe, google: settings!.google };
}

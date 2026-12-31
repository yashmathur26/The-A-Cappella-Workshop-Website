import "./env";
import { createHash, randomBytes } from "crypto";

/**
 * Google sign-in through this site's own address. Google shows parents the
 * address it sends them back to, so going through Supabase displays
 * "<project>.supabase.co". Here Google returns to our /auth/google/callback and
 * we hand its ID token to Supabase. Without these two settings, sign-in still
 * works through Supabase's address.
 */
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";

export const GOOGLE_CALLBACK_PATH = "/auth/google/callback";
export const hasOwnGoogleSignIn = () => Boolean(CLIENT_ID && CLIENT_SECRET);

const sha256 = (value: string) => createHash("sha256").update(value);

export function startGoogle(redirectUri: string, email?: string) {
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    ...(email ? { login_hint: email } : { prompt: "select_account" }),
    state,
    nonce: sha256(nonce).digest("hex"), // Supabase hashes the raw nonce and compares
    code_challenge: sha256(verifier).digest("base64url"),
    code_challenge_method: "S256",
  })}`;
  return { url, cookie: [state, nonce, verifier].join(".") };
}

/** Swap Google's one-time code for an ID token. Throws unless `state` matches this browser's cookie. */
export async function finishGoogle(redirectUri: string, code: string, state: string, cookie: string) {
  const [savedState, nonce, verifier] = cookie.split(".");
  if (!code || !savedState || !nonce || !verifier || state !== savedState) throw new Error("state mismatch");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await r.json()) as { id_token?: string; access_token?: string; error?: string };
  if (!r.ok || !body.id_token) throw new Error(`Google token exchange: ${body.error ?? r.status}`);
  return { token: body.id_token, access_token: body.access_token, nonce };
}

import { createSign } from "crypto";

/**
 * Reads and writes Google Sheets as the website's own Google "service account".
 * It can only open sheets that have been shared with its email address.
 * GOOGLE_SERVICE_ACCOUNT_KEY is the JSON key file's contents.
 */
type Key = { client_email: string; private_key: string };

function readKey(): Key | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  if (!raw) return null;
  try {
    const key = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
    if (typeof key.client_email === "string" && typeof key.private_key === "string") return key;
  } catch { /* reported below, without the key itself */ }
  console.error("[sheets] GOOGLE_SERVICE_ACCOUNT_KEY isn't a Google service account key file");
  return null;
}
const key = readKey();

/** The address to share a sheet with, or null while there's no key. */
export const sheetsAccount = () => key?.client_email ?? null;
export const spreadsheetId = (link: string) => link.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] ?? null;

/** Google said no because the sheet isn't shared with the website, or not as an editor. */
export class SheetAccessError extends Error {}

let token: { value: string; until: number } | null = null;
let asking: Promise<string> | null = null;

async function newToken(): Promise<string> {
  if (!key) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claim = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: key.client_email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })}`;
  const assertion = `${claim}.${createSign("RSA-SHA256").update(claim).sign(key.private_key, "base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google didn't accept the website's key (${res.status} ${body.error ?? ""})`);
  token = { value: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
  return token.value;
}

async function call(path: string, body?: object): Promise<any> {
  const bearer = token && token.until > Date.now() ? token.value : await (asking ??= newToken().finally(() => { asking = null; }));
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, {
    method: body ? "POST" : "GET", signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${bearer}`, ...(body && { "content-type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const why = `Google Sheets ${res.status}: ${String(data.error?.message ?? "").slice(0, 300)}`;
  // 403 is also what Google says while the Sheets API is off for the project.
  if ((res.status === 403 && data.error?.status === "PERMISSION_DENIED" && !/has not been used|disabled/i.test(why)) || res.status === 404) throw new SheetAccessError(why);
  throw new Error(why);
}

export type Cell = string | number | boolean;
export type Tab = { id: number; title: string; rows: Cell[][] };
export type SheetRequest = Record<string, unknown>;

export async function listTabs(id: string): Promise<{ id: number; title: string }[]> {
  const { sheets } = await call(`${id}?fields=sheets.properties(sheetId,title,sheetType)`);
  return (sheets ?? []).map((s: any) => s.properties).filter((p: any) => (p.sheetType ?? "GRID") === "GRID")
    .map((p: any) => ({ id: p.sheetId ?? 0, title: p.title }));
}

/** `shown`: text exactly as the sheet shows it, dates included. Otherwise the plain values. */
export async function readTabs(id: string, tabs: { id: number; title: string }[], shown = false): Promise<Tab[]> {
  if (!tabs.length) return [];
  const query = new URLSearchParams({ valueRenderOption: shown ? "FORMATTED_VALUE" : "UNFORMATTED_VALUE" });
  for (const t of tabs) query.append("ranges", `'${t.title.replace(/'/g, "''")}'`);
  const { valueRanges } = await call(`${id}/values:batchGet?${query}`);
  return tabs.map((t, i) => ({ ...t, rows: valueRanges?.[i]?.values ?? [] }));
}

/** All of the changes are made, or none of them. */
export async function changeSheet(id: string, requests: SheetRequest[]): Promise<void> {
  if (requests.length) await call(`${id}:batchUpdate`, { requests });
}

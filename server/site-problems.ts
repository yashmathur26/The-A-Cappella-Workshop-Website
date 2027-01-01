import { createHash } from "crypto";
import type { AdminProblem, ProblemKind } from "@shared/admin";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

type Report = { kind: ProblemKind; message: string; detail?: string; page?: string; browser?: string; email?: string };
type Row = {
  fingerprint: string; email: string; kind: ProblemKind; message: string; detail: string; page: string; browser: string;
  is_test: boolean; times: number; fixed: boolean; first_seen: string; last_seen: string;
};

const memory: Row[] = []; // used only while Supabase isn't connected
const cut = (s: string | undefined, max: number) => (s ?? "").slice(0, max);
/** Ids differ every time, and would make each repeat look like a new problem. */
const withoutIds = (s: string) =>
  s.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id").replace(/\b(cs|pi)_[A-Za-z0-9_]{10,}/g, ":id");

/** "Safari on iPhone" from a user agent. */
export function browserName(ua = ""): string {
  if (!ua) return "";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Another browser";
  const on = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "";
  return on ? `${app} on ${on}` : app;
}

/** Note something that went wrong, for the admin page. Never throws and never blocks the visitor. */
export async function recordProblem(r: Report): Promise<void> {
  try {
    const now = new Date().toISOString();
    const row: Row = {
      fingerprint: "", kind: r.kind, email: cut(r.email, 254).toLowerCase(),
      message: cut(withoutIds(r.message), 500) || "Unknown problem", detail: cut(r.detail, 3000), page: cut(withoutIds(r.page ?? ""), 200),
      browser: browserName(r.browser), is_test: process.env.NODE_ENV === "development",
      times: 1, fixed: false, first_seen: now, last_seen: now,
    };
    row.fingerprint = createHash("sha256").update([row.kind, row.message, row.page, row.is_test].join("|")).digest("hex").slice(0, 32);

    if (!hasSupabaseKeys()) {
      const old = memory.find((m) => m.fingerprint === row.fingerprint && m.email === row.email);
      if (old) Object.assign(old, { times: old.times + 1, last_seen: now, fixed: false });
      else if (memory.length < 200) memory.push(row);
      return;
    }
    const table = () => dbAsServer().from("site_problems");
    const { data: old, error } = await table().select("id, times").eq("fingerprint", row.fingerprint).eq("email", row.email).maybeSingle();
    if (error) throw new Error(error.message);
    // Happening again reopens a problem that was marked fixed.
    const saved = old
      ? await table().update({ times: old.times + 1, last_seen: now, fixed: false, detail: row.detail, browser: row.browser }).eq("id", old.id)
      : await table().upsert(row, { onConflict: "fingerprint,email", ignoreDuplicates: true });
    if (saved.error) throw new Error(saved.error.message);
  } catch (err) {
    console.warn("[problems] could not record a problem:", err instanceof Error ? err.message : err);
  }
}

export async function listProblems(): Promise<AdminProblem[]> {
  let rows: Row[] = [...memory];
  if (hasSupabaseKeys()) {
    const { data, error } = await dbAsServer().from("site_problems").select("*").not("kind", "like", "zelle%").order("last_seen", { ascending: false }).limit(1000);
    if (error) throw new Error(error.message);
    rows = data as Row[];
  }
  const groups = new Map<string, AdminProblem>();
  for (const r of rows.sort((a, b) => b.last_seen.localeCompare(a.last_seen))) {
    const g = groups.get(r.fingerprint);
    if (!g) {
      groups.set(r.fingerprint, {
        fingerprint: r.fingerprint, kind: r.kind, message: r.message, detail: r.detail, page: r.page, isTest: r.is_test,
        people: r.email ? [r.email] : [], browsers: r.browser ? [r.browser] : [],
        times: r.times, firstSeen: r.first_seen, lastSeen: r.last_seen, fixed: r.fixed,
      });
      continue;
    }
    g.times += r.times;
    g.fixed &&= r.fixed;
    if (r.first_seen < g.firstSeen) g.firstSeen = r.first_seen;
    if (r.email) g.people.push(r.email);
    if (r.browser && !g.browsers.includes(r.browser)) g.browsers.push(r.browser);
  }
  return Array.from(groups.values());
}

export async function markProblem(fingerprint: string, fixed: boolean): Promise<void> {
  if (!hasSupabaseKeys()) return memory.forEach((m) => { if (m.fingerprint === fingerprint) m.fixed = fixed; });
  const { error } = await dbAsServer().from("site_problems").update({ fixed }).eq("fingerprint", fingerprint);
  if (error) throw new Error(error.message);
}

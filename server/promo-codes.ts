import type Stripe from "stripe";
import type { PromoCode } from "@shared/promo";
import { campToday, campYear } from "@shared/site-settings";
import { seasonOf } from "./parent-sync";
import { loadSessions } from "./balance";
import { isAccountPreview } from "./preview-accounts";
import { testSessions } from "./test-checkout";
import { promoCodes } from "./site-settings";
import { zelleCodeUses } from "./zelle";

type Use = { code: string; at: number; summer: number };

/** The summer an order was for, from its weeks. */
function summerOf(items: string | undefined): number {
  try {
    return Math.max(0, ...(JSON.parse(items ?? "[]") as any[]).map((i) => seasonOf(String(i.week_id), String(i.week_label ?? ""))));
  } catch {
    return 0;
  }
}
let cache: { uses: Use[]; at: number } | null = null;

/** Every paid order that used a code, from Stripe. */
async function loadUses(stripe: Stripe | null, maxAgeMs: number): Promise<Use[]> {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.uses;
  const uses = (isAccountPreview() || !stripe ? testSessions() : await loadSessions(stripe))
    .map((s) => ({ code: (s.metadata?.appliedCode || s.metadata?.promoCode || "").trim().toUpperCase(), at: s.created * 1000, summer: summerOf(s.metadata?.items_json) }))
    .filter((u) => u.code);
  for (const u of await zelleCodeUses()) uses.push({ code: u.code, at: u.at, summer: Math.max(0, ...u.weekIds.map((id) => seasonOf(id, ""))) });
  cache = { uses, at: Date.now() };
  return uses;
}

/** Limits start again each summer. */
const countFor = (code: PromoCode, uses: Use[]) =>
  uses.filter((u) => u.code === code.code && u.summer === campYear() && (!code.countFrom || u.at >= Date.parse(code.countFrom))).length;

export async function codeUses(stripe: Stripe | null): Promise<Record<string, number>> {
  const uses = await loadUses(stripe, 60_000);
  return Object.fromEntries(promoCodes().map((c) => [c.code, countFor(c, uses)]));
}

export type CodeCheck = { valid: true; code: PromoCode; usesLeft: number | null } | { valid: false; message: string };

export async function checkCode(stripe: Stripe | null, input: string): Promise<CodeCheck> {
  const typed = input.trim().toUpperCase();
  const code = promoCodes().find((c) => c.code === typed);
  if (!code) return { valid: false, message: "Invalid promo/referral code" };
  if (code.expires && campToday() > code.expires) {
    const day = new Date(`${code.expires}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    return { valid: false, message: `${code.code} has expired. It was valid until ${day}.` };
  }
  if (code.maxUses === null) return { valid: true, code, usesLeft: null };
  const usesLeft = code.maxUses - countFor(code, await loadUses(stripe, 15_000));
  if (usesLeft <= 0) return { valid: false, message: `This code has already been used ${code.maxUses} ${code.maxUses === 1 ? "time" : "times"} this summer.` };
  return { valid: true, code, usesLeft };
}

import type Stripe from "stripe";
import { findWeek } from "@shared/site-settings";
import { getCampLocationName, getCampWeekLabel } from "@shared/camp-week-labels";
import { computeOutstandingForEmail, getWeekFullPriceCents, normalizeChildName, type BalanceResult } from "./balance";
import { dbAsServer, hasSupabaseKeys } from "./supabase";
import { justPaidWeeks } from "./zelle";

/** The summer a week belongs to, from its scheduled dates (or the year in its label). */
export function seasonOf(weekId: string, weekLabel: string): number {
  const year = findWeek(weekId)?.start.slice(0, 4) ?? weekLabel.match(/\b20\d{2}\b/)?.[0];
  return year ? Number(year) : new Date().getFullYear();
}

// "<normalised child name>::<weekId>", built in balance.ts
const nameKeyOf = (itemId: string) => itemId.slice(0, itemId.lastIndexOf("::"));

/** Adds weeks whose Zelle payment has come in but isn't on the sheet yet. Once it is, the sheet's figures are used. */
export function addJustPaid(result: BalanceResult, weeks: Awaited<ReturnType<typeof justPaidWeeks>>): void {
  for (const w of weeks) {
    const id = `${normalizeChildName(w.childName)}::${w.weekId}`;
    if (result.history.some((h) => h.id === id)) continue;
    const week = { id, studentName: w.childName, weekId: w.weekId, weekLabel: getCampWeekLabel(w.weekId), locationName: getCampLocationName(w.weekId), fullPriceCents: getWeekFullPriceCents(w.weekId) };
    const due = w.full ? 0 : Math.max(0, week.fullPriceCents - w.cents);
    result.history.push({ ...week, amountPaidCents: w.cents, signedUpAt: w.at, status: due ? "deposit_paid" : "paid_in_full" });
    if (due) result.items.push({ ...week, depositPaidCents: w.cents, balanceDueCents: due });
  }
}

/**
 * Copy what Stripe and the tracker sheet say about a parent into campers and
 * enrollments. Those two stay the source of truth, so this can run any number
 * of times and corrects itself.
 */
export async function syncParent(stripe: Stripe, parent: { id: string; email: string }): Promise<BalanceResult> {
  const result = await computeOutstandingForEmail(stripe, parent.email);
  // Only speeds things up, so a problem here doesn't stop the rest.
  addJustPaid(result, await justPaidWeeks(parent.email.trim().toLowerCase()).catch((err) => { console.error("[zelle] new payments not looked up:", err instanceof Error ? err.message : err); return []; }));
  const db = dbAsServer();
  const due = new Map(result.items.map((i) => [i.id, i.balanceDueCents]));

  const names = new Map<string, string>();
  for (const h of result.history) {
    const key = nameKeyOf(h.id);
    if (key && !names.has(key)) names.set(key, h.studentName);
  }

  let keptIds: string[] = [];
  if (names.size > 0) {
    const { data: campers, error } = await db
      .from("campers")
      .upsert(
        Array.from(names, ([name_key, full_name]) => ({ parent_id: parent.id, name_key, full_name })),
        { onConflict: "parent_id,name_key" },
      )
      .select("id, name_key");
    if (error) throw new Error(`campers sync: ${error.message}`);
    const camperIds = new Map(campers.map((c) => [c.name_key as string, c.id as string]));

    const { data: rows, error: enrollError } = await db
      .from("enrollments")
      .upsert(
        result.history
          .filter((h) => camperIds.has(nameKeyOf(h.id)))
          .map((h) => ({
            camper_id: camperIds.get(nameKeyOf(h.id)),
            parent_id: parent.id,
            week_id: h.weekId,
            season: seasonOf(h.weekId, h.weekLabel),
            week_label: h.weekLabel,
            location_name: h.locationName,
            full_price_cents: h.fullPriceCents,
            paid_cents: h.amountPaidCents,
            balance_due_cents: due.get(h.id) ?? 0,
            status: due.has(h.id) ? "deposit_paid" : "paid_in_full",
          })),
        { onConflict: "camper_id,week_id" },
      )
      .select("id");
    if (enrollError) throw new Error(`enrollments sync: ${enrollError.message}`);
    keptIds = rows.map((r) => r.id as string);
  }

  // Anything no longer on record (a full refund, a corrected name) is marked
  // cancelled, but only if the tracker sheet really loaded: otherwise a Google
  // outage would cancel every family who paid by Zelle or check.
  if (result.sheetLoaded) {
    let stale = db.from("enrollments").update({ status: "cancelled", balance_due_cents: 0 }).eq("parent_id", parent.id).neq("status", "cancelled");
    if (keptIds.length > 0) stale = stale.not("id", "in", `(${keptIds.join(",")})`);
    const { error } = await stale;
    if (error) throw new Error(`enrollments cleanup: ${error.message}`);
  }
  return result;
}

/**
 * After a paid checkout. Finds the account by id or, for a guest, by email.
 * Never throws: the dashboard re-syncs on its next load anyway.
 */
export async function syncFromCheckout(stripe: Stripe, session: Stripe.Checkout.Session): Promise<void> {
  if (!hasSupabaseKeys()) return;
  try {
    const db = dbAsServer();
    const id = session.metadata?.parentId;
    const email = (session.metadata?.parentEmail || session.customer_details?.email || "").trim().toLowerCase();
    const profiles = db.from("profiles").select("id, email");
    const { data, error } = await (id ? profiles.eq("id", id) : profiles.eq("email", email)).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    if (data) await syncParent(stripe, data as { id: string; email: string });
  } catch (err) {
    console.error(`[parents] sync after checkout ${session.id} failed:`, err instanceof Error ? err.message : err);
  }
}

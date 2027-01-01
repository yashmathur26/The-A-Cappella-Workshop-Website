import type Stripe from "stripe";
import { zelleHolds } from "./zelle";
import { campToday, campYear, isRegistrationOpen } from "@shared/site-settings";
import { groupStudents, loadEveryone } from "./admin-data";
import { normalizeChildName, safeParseArray, sessionEmail } from "./balance";
import { IGNORED_SESSIONS } from "./ignored-sessions";
import { maxFor, setSignupCounts, weeksWithMax } from "./site-settings";
import { testSessions } from "./test-checkout";

/**
 * How many students have a spot in each week, so a week closes at the most the
 * admin page allows. A spot is anyone who has paid, by card or on the expenses
 * sheet, and isn't cancelled or refunded.
 *
 * Working out every family takes a while, so that's done now and then, and card
 * payments made since are added to it from one quick look at Stripe.
 */
type Session = Stripe.Checkout.Session;
type Full = { at: number; seen: Set<string>; counts: Map<string, number>; holders: Set<string> };

/** Stripe's shortest is 30 minutes. A family paying holds their spot for that long. */
export const CHECKOUT_MINUTES = 31;
/** Checkout pages last a day at most, so an older one can't be paid now. */
const RECENT_MS = 25 * 60 * 60_000;
const FULL_MAX_AGE_MS = 30 * 60_000;

let full: Full | null = null;
let working: Promise<Full> | null = null;

const isPaid = (s: Session) => s.payment_status === "paid" || (s.payment_status === "no_payment_required" && s.status === "complete");
const keyOf = (email: string, child: string, weekId: string) => `${email}|${normalizeChildName(child)}|${weekId}`;
const spotsIn = (s: Session) =>
  s.metadata?.paymentType === "balance" ? [] : safeParseArray(s.metadata?.items_json).filter((i) => i?.week_id)
    .map((i) => ({ weekId: String(i.week_id), key: keyOf(sessionEmail(s), i.student_name || s.metadata?.childName || "", String(i.week_id)) }));

async function recentSessions(stripe: Stripe): Promise<Session[]> {
  const found: Session[] = [...testSessions()];
  for await (const s of stripe.checkout.sessions.list({ limit: 100, created: { gte: Math.floor((Date.now() - RECENT_MS) / 1000) } })) found.push(s);
  return found.filter((s) => !IGNORED_SESSIONS.has(s.id));
}

/** From every record there is. `maxAgeMs` 0 reads them all again. */
async function countEveryone(stripe: Stripe, maxAgeMs: number): Promise<Full> {
  if (full && Date.now() - full.at < maxAgeMs) return full;
  working ??= (async () => {
    const at = Date.now();
    // First, so a payment made while the rest loads is counted below and not missed.
    const seen = new Set((await recentSessions(stripe)).filter(isPaid).map((s) => s.id));
    const { data } = await loadEveryone(stripe, true);
    const counts = new Map<string, number>();
    const holders = new Set<string>();
    for (const student of groupStudents(data)) {
      for (const w of student.weeks) {
        if (w.status === "form_only" || w.onSheet?.status === "CANCELLED") continue;
        const weekId = w.onSheet?.movedToId ?? w.weekId;
        counts.set(weekId, (counts.get(weekId) ?? 0) + 1);
        for (const email of student.emails) holders.add(keyOf(email, student.name, weekId)).add(keyOf(email, student.name, w.weekId));
      }
    }
    return (full = { at, seen, counts, holders });
  })().finally(() => { working = null; });
  return working;
}

/** Spots taken now, and the ones held by families on the payment page. */
async function countNow(stripe: Stripe, maxAgeMs = FULL_MAX_AGE_MS) {
  const base = await countEveryone(stripe, maxAgeMs);
  const sessions = await recentSessions(stripe);
  const counts = new Map(base.counts);
  const added = new Set<string>();
  for (const s of sessions) {
    if (!isPaid(s) || base.seen.has(s.id)) continue;
    for (const { weekId, key } of spotsIn(s)) {
      if (base.holders.has(key) || added.has(key)) continue;
      added.add(key);
      counts.set(weekId, (counts.get(weekId) ?? 0) + 1);
    }
  }
  const held = new Map<string, Set<string>>();
  // Families who chose Zelle and haven't paid yet.
  for (const h of await zelleHolds()) {
    const key = keyOf(h.email, h.childName, h.weekId);
    if (!base.holders.has(key) && !added.has(key)) held.set(h.weekId, (held.get(h.weekId) ?? new Set()).add(key));
  }
  for (const s of sessions) {
    if (s.status !== "open" || s.expires_at * 1000 <= Date.now()) continue;
    for (const { weekId, key } of spotsIn(s)) if (!base.holders.has(key) && !added.has(key)) held.set(weekId, (held.get(weekId) ?? new Set()).add(key));
  }
  setSignupCounts(counts); // opens or closes weeks on the website
  return { counts, held, at: base.at };
}

/** For the admin page. */
export async function signupCounts(stripe: Stripe): Promise<Record<string, number>> {
  return Object.fromEntries((await countNow(stripe, 5 * 60_000)).counts);
}

/** After a payment, a change to a week, or now and then. Never throws. */
export async function updateWeekCounts(stripe: Stripe | null, fresh = false): Promise<void> {
  if (!stripe || !weeksWithMax().length) return;
  await countNow(stripe, fresh ? 0 : FULL_MAX_AGE_MS).catch((err) => console.error("[weeks] sign-ups not counted:", err instanceof Error ? err.message : err));
}

export function startWeekCounts(stripe: Stripe | null) {
  // Nothing to close unless families can sign up for a week that hasn't started.
  const tick = () => {
    if (isRegistrationOpen() && weeksWithMax().some((w) => w.start > campToday() && Number(w.start.slice(0, 4)) === campYear())) void updateWeekCounts(stripe);
  };
  setTimeout(tick, 3_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}

/** `waiting`: the last spots aren't paid for yet, but somebody is paying now. */
export class WeekFull extends Error {
  constructor(readonly weekId: string, readonly waiting: boolean) { super("week full"); }
}

let line: Promise<unknown> = Promise.resolve();

/** Starts a checkout only if every week in it has room. One at a time, so two families can't both take the last spot. */
export function takeSpots<T>(stripe: Stripe, order: { weekIds: string[]; email: string; childName: string }, start: () => Promise<T>): Promise<T> {
  const limited = order.weekIds.filter((id) => maxFor(id) !== null);
  if (!limited.length) return start();
  const turn = line.then(async () => {
    const { counts, held } = await countNow(stripe);
    for (const weekId of limited) {
      const max = maxFor(weekId);
      if (max === null) continue;
      const taken = counts.get(weekId) ?? 0;
      if (taken >= max) throw new WeekFull(weekId, false);
      // Going back and trying again isn't a second spot.
      const others = new Set(held.get(weekId));
      others.delete(keyOf(order.email.trim().toLowerCase(), order.childName, weekId));
      if (taken + others.size >= max) throw new WeekFull(weekId, true);
    }
    return start();
  });
  line = turn.catch(() => {});
  return turn;
}

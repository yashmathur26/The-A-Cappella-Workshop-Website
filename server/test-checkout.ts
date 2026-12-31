import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type Stripe from "stripe";
import type { CampsSetting } from "@shared/site-settings";

/**
 * Free sign-ups for testing on localhost. Under `npm run dev` checkout skips
 * Stripe: the order is written to .local/test-registrations.json (ignored by
 * git) and read back as if it had been paid, so balances and the dashboard
 * behave as they would for a real family. Delete that file to start over.
 *
 * `npm start`, which the live site runs, sets NODE_ENV=production and never
 * gets here.
 */
export const isFreeCheckout = () => process.env.NODE_ENV === "development";

/**
 * A $0 week has no deposit or balance to try. On localhost, and on the live
 * site while practice is on, it gets a pretend $500 price and is marked so that
 * checkout charges nothing. A week with a real price is never marked.
 */
export const withTestPrices = (camps: CampsSetting): CampsSetting => ({
  ...camps,
  weeks: camps.weeks.map(({ pretend, ...w }) => (w.price === 0 && (isFreeCheckout() || camps.practice) ? { ...w, price: 500, pretend: true as const } : w)),
});

/**
 * What a practice order on the live site would have cost, kept with the $0
 * Stripe order: cents for each practice week, null for one really paid for.
 */
export const practiceMetadata = (amounts: number[], pretend: boolean[]): Record<string, string> =>
  pretend.some(Boolean) ? { practice_json: JSON.stringify(amounts.map((a, i) => (pretend[i] ? a : null))) } : {};
export function practiceAmounts(metadata: Record<string, string> | null | undefined): (number | null)[] {
  try {
    const list = JSON.parse(metadata?.practice_json ?? "[]");
    return Array.isArray(list) ? list.map((a) => (typeof a === "number" ? a : null)) : [];
  } catch {
    return [];
  }
}

const FILE = path.join(process.cwd(), ".local", "test-registrations.json");

type TestOrder = {
  id: string;
  created: number;
  /** What each week would have cost, in the order of the metadata's items. */
  amounts: number[];
  metadata: Record<string, string>;
};

function readOrders(): TestOrder[] {
  if (!isFreeCheckout() || !fs.existsSync(FILE)) return [];
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

const asSession = (o: TestOrder) =>
  ({ id: o.id, created: o.created, metadata: o.metadata, payment_status: "paid" }) as unknown as Stripe.Checkout.Session;

export const testSessions = () => readOrders().map(asSession);

/** Amounts for a test order, or null when the id belongs to a real Stripe session. */
export const testAmounts = (id: string) => readOrders().find((o) => o.id === id)?.amounts ?? null;

export function saveTestOrder(metadata: Record<string, string | number>, amounts: number[]): Stripe.Checkout.Session {
  if (!isFreeCheckout()) throw new Error("Free checkout is only for local testing");
  const order: TestOrder = {
    id: `test_free_${randomUUID()}`,
    created: Math.floor(Date.now() / 1000),
    amounts,
    metadata: Object.fromEntries(Object.entries(metadata).map(([k, v]) => [k, String(v)])),
  };
  const orders = [...readOrders(), order];
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(orders, null, 2));
  return asSession(order);
}

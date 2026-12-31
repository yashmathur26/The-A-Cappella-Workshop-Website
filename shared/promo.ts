import { z } from "zod";

/** Deposits are the same for every week. */
export const DEPOSIT_DOLLARS = 150;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

/** How a code changes the price. Sent to the browser only for a code someone has typed in. */
export const promoRuleSchema = z.object({
  /** dollars: off the order once. percent: off each week. price: what each week costs instead. */
  off: z.enum(["dollars", "percent", "price"]),
  amount: z.number().min(0).max(5000),
  /** full: only weeks paid in full. any: deposits too. */
  on: z.enum(["full", "any"]),
  /** Week ids it works for. Empty means all. */
  weeks: z.array(z.string().max(40)).max(100),
});
export type PromoRule = z.infer<typeof promoRuleSchema>;

export const promoCodeSchema = promoRuleSchema.extend({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9 _-]{1,29}$/, "Use 2 to 30 letters and numbers"),
  group: z.enum(["promo", "parent", "staff"]),
  maxUses: z.number().int().min(1).max(100_000).nullable(),
  /** Last day it works. */
  expires: isoDay.nullable(),
  /** Uses before this don't count, so a code that's added again starts from zero. */
  countFrom: z.string().max(40).nullable(),
}).refine((c) => c.off !== "percent" || (c.amount > 0 && c.amount <= 100), { message: "Use a percentage from 1 to 100", path: ["amount"] })
  .refine((c) => c.off !== "dollars" || c.amount > 0, { message: "Enter how much it takes off", path: ["amount"] });
export type PromoCode = z.infer<typeof promoCodeSchema>;

export type CartLine = { weekId: string; paymentType: "full" | "deposit"; price: number };
const cents = (dollars: number) => Math.round(dollars * 100) / 100;

/**
 * The price of each week once a code is applied. The browser uses this to show
 * the total and the server uses it to charge, so the two always agree.
 */
export function priceCart(lines: CartLine[], rule: PromoRule | null): { prices: number[]; saved: number; problem: "deposit" | "weeks" | null } {
  const before = lines.map((l) => l.price);
  if (!rule) return { prices: before, saved: 0, problem: null };
  const rightWeek = lines.map((l) => !rule.weeks.length || rule.weeks.includes(l.weekId));
  const works = lines.map((l, i) => rightWeek[i] && (rule.on === "any" || l.paymentType === "full"));
  if (!works.some(Boolean)) return { prices: before, saved: 0, problem: rightWeek.some(Boolean) ? "deposit" : "weeks" };
  const last = works.lastIndexOf(true);
  const prices = before.map((price, i) => {
    if (!works[i]) return price;
    if (rule.off === "percent") return cents(price * (1 - rule.amount / 100));
    if (rule.off === "price") return Math.min(price, rule.amount);
    return i === last ? Math.max(0, cents(price - rule.amount)) : price;
  });
  return { prices, saved: cents(before.reduce((a, b) => a + b, 0) - prices.reduce((a, b) => a + b, 0)), problem: null };
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
export const describeRule = (r: PromoRule) =>
  r.off === "price" ? `${money(r.amount)} per week` : r.off === "percent" ? `${r.amount}% off` : `${money(r.amount)} off`;

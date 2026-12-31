import type { PromoCode } from "@shared/promo";
import { REFERRAL_CODES } from "@shared/referral-codes";

/** The codes in use before they moved to the admin page. Server only, so they can't be read from the website's code. */
export const DEFAULT_CODES: PromoCode[] = [
  { code: "EARLYBIRD", group: "promo", off: "percent", amount: 10, on: "full", weeks: [], maxUses: null, expires: "2026-02-15", countFrom: null },
  { code: "EXTRA", group: "promo", off: "percent", amount: 50, on: "any", weeks: ["lex-wk3", "lex-wk5"], maxUses: null, expires: null, countFrom: null },
  { code: "DOLLAR", group: "promo", off: "price", amount: 1, on: "any", weeks: [], maxUses: null, expires: null, countFrom: null },
  ...REFERRAL_CODES.map((c): PromoCode => ({
    code: c.code, group: c.type, off: "dollars", amount: c.discountCents / 100, on: "full", weeks: [], maxUses: c.maxUses, expires: null, countFrom: null,
  })),
];

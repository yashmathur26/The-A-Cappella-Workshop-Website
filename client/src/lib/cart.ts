import { DEPOSIT_DOLLARS, priceCart, type PromoRule } from '@shared/promo';
import { FREE_CHECKOUT, isFreeWeek } from '@/lib/season';
import { findWeek, LOCATIONS, weekLabel, weeksFor } from '@shared/site-settings';
import { isWeekClosed } from './camp-weeks';
import { settingsReady } from './season';

export interface CartItem {
  weekId: string;
  label: string;
  price: number;
  paymentType: 'full' | 'deposit';
  location?: string; // Location name, e.g. "Lexington"
}

/** A code the server has said is valid. The server checks it again at checkout. */
export type AppliedCode = PromoRule & { code: string };

export const CART_KEY = 'acappella-cart-2';
const CODE_KEY = 'acappella-code';

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
const changed = () => window.dispatchEvent(new CustomEvent('cartUpdated'));

export class CartManager {
  static getCart(): CartItem[] {
    const stored = read<CartItem[]>(CART_KEY);
    if (!Array.isArray(stored)) return [];
    const items = stored.filter((item) => item && typeof item === 'object' && item.weekId && item.paymentType);
    return settingsReady ? this.bringUpToDate(items) : items;
  }

  /**
   * A cart lives in the browser indefinitely, so drop weeks that have started,
   * filled up or been taken down since, and use today's prices. Never saved from
   * here: a tab opened before a price changed would change the cart in the others.
   */
  private static bringUpToDate(items: CartItem[]): CartItem[] {
    return items.flatMap((item) => {
      const week = findWeek(item.weekId);
      const onSale = week && weeksFor(week.location).some((w) => w.id === week.id && w.status === 'open');
      if (!onSale || isWeekClosed(item.weekId)) return [];
      const paymentType = week.price === 0 ? 'full' as const : item.paymentType;
      return [{ ...item, paymentType, label: weekLabel(week), price: paymentType === 'deposit' ? DEPOSIT_DOLLARS : week.price }];
    });
  }

  /** Weeks from a saved form that can still be bought, as they'd be in the cart today. */
  static stillOpen(items: Pick<CartItem, 'weekId' | 'paymentType'>[]): CartItem[] {
    return this.bringUpToDate(items.map((i) => ({ ...i, label: '', price: 0, location: LOCATIONS.find((l) => l.id === findWeek(i.weekId)?.location)?.name })));
  }

  static setCart(items: CartItem[]): void {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
  }

  static addToCart(weekId: string, paymentType: 'full' | 'deposit', week: { label: string; price: number }, location?: string): { success: boolean; error?: string; currentLocation?: string } {
    const cart = this.getCart();

    // Weeks that have already started are closed to new signups.
    if (isWeekClosed(weekId)) return { success: false, error: 'week_closed' };

    const cartLocation = cart[0]?.location;
    if (location && cartLocation && cartLocation !== location) {
      return { success: false, error: 'location_mismatch', currentLocation: cartLocation };
    }

    const price = paymentType === 'full' ? week.price : DEPOSIT_DOLLARS;
    this.setCart([...cart.filter((item) => item.weekId !== weekId), { weekId, label: week.label, price, paymentType, location }]);
    changed();
    return { success: true };
  }

  /** Used when a code that only works on full payments is entered with deposits in the cart, and the customer chooses to switch. */
  static convertDepositsToFull(): void {
    this.setCart(this.asFullPayments());
    changed();
  }
  static asFullPayments(): CartItem[] {
    return this.getCart().map((item) => ({ ...item, paymentType: 'full' as const, price: findWeek(item.weekId)?.price ?? item.price }));
  }

  static removeFromCart(weekId: string): void {
    this.setCart(this.getCart().filter((item) => item.weekId !== weekId));
    changed();
  }

  static clearCart(): void {
    this.setCart([]);
    this.clearAppliedCode();
  }

  static getCartItems = () => CartManager.getCart();
  static getCartCount = () => CartManager.getCart().length;
  static isInCart = (weekId: string) => CartManager.getCart().some((item) => item.weekId === weekId);
  static getPaymentType = (weekId: string) => CartManager.getCart().find((item) => item.weekId === weekId)?.paymentType ?? null;
  static getCartSubtotal = () => CartManager.getCart().reduce((total, item) => total + item.price, 0);

  /** Prices with the applied code, worked out exactly as the server does. */
  static priced = () => priceCart(CartManager.getCart(), CartManager.getAppliedCode());
  static getDiscountAmount = () => CartManager.priced().saved;
  /** What will really be charged, so weeks that are free for testing count as nothing. */
  static getCartTotal = () => {
    const cart = CartManager.getCart();
    return Math.round(CartManager.priced().prices.reduce((sum, price, i) => sum + (isFreeWeek(cart[i].weekId) ? 0 : price), 0) * 100) / 100;
  };
  /** Checkout is free because this is only a test. */
  static isFreeTest = () => FREE_CHECKOUT || (CartManager.getCartCount() > 0 && CartManager.getCart().every((item) => isFreeWeek(item.weekId)));

  static getAppliedCode(): AppliedCode | null {
    const code = read<AppliedCode>(CODE_KEY);
    return code?.code && Array.isArray(code.weeks) ? code : null;
  }
  static setAppliedCode({ code, off, amount, on, weeks }: AppliedCode): void {
    localStorage.setItem(CODE_KEY, JSON.stringify({ code, off, amount, on, weeks }));
    changed();
  }
  static clearAppliedCode(): void {
    localStorage.removeItem(CODE_KEY);
    changed();
  }
  static getAppliedCodeDisplay = () => CartManager.getAppliedCode()?.code ?? '';
}

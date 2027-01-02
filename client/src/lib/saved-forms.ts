import { readChildCount, sameName, saveChildCount } from '@/components/ChildPicker';
import type { RegistrationContact } from '@/components/RegistrationForm';
import { CartManager, type AppliedCode, type CartItem } from '@/lib/cart';
import { FORMS_KEY } from '@/lib/session';
import type { DashboardCamper } from '@shared/parent-forms';
import type { FormAnswers, FormLocation } from '@shared/google-form';

/**
 * Registration forms that were sent but not paid for yet, so a parent who comes
 * back can carry on. Kept in this browser only, until the payment or sign-out.
 */
export type SavedForm = {
  at: number; /** The account it belongs to, once they're signed in. */ owner: string;
  location: FormLocation; contact: RegistrationContact; answers: FormAnswers;
  /** The weeks on the form they sent. */ weeks: string[];
  items: Pick<CartItem, 'weekId' | 'paymentType'>[]; code: AppliedCode | null;
  /** How they last went to pay. */ paying?: 'card' | { zelle: string };
};
const KEEP_MS = 60 * 24 * 60 * 60_000;
const MOST = 5;

export function savedForms(): SavedForm[] {
  try {
    const list = JSON.parse(localStorage.getItem(FORMS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((f) => f?.contact?.childName && Array.isArray(f.items) && Date.now() - f.at < KEEP_MS) : [];
  } catch {
    return [];
  }
}
function write(list: SavedForm[]) {
  // Private windows can refuse. Then there's just nothing to come back to.
  try { localStorage.setItem(FORMS_KEY, JSON.stringify(list.slice(0, MOST))); } catch { /* not saved */ }
}
const isFor = (f: SavedForm, location: string, child: string) => f.location === location && sameName(f.contact.childName, child);
const cartNow = () => ({ items: CartManager.getCart().map(({ weekId, paymentType }) => ({ weekId, paymentType })), code: CartManager.getAppliedCode() });
export const sameWeeks = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
const cartIs = (f: SavedForm) => sameWeeks(CartManager.getCart().map((i) => i.weekId), f.items.map((i) => i.weekId));

export function saveForm(form: Pick<SavedForm, 'owner' | 'location' | 'contact' | 'answers'>) {
  const cart = cartNow();
  write([{ ...form, ...cart, at: Date.now(), weeks: cart.items.map((i) => i.weekId) }, ...savedForms().filter((f) => !isFor(f, form.location, form.contact.childName))]);
}
/** They went on to pay, with what's in the cart now. */
export function noteFormPaying(location: string, child: string, owner: string, paying: NonNullable<SavedForm['paying']>) {
  write(savedForms().map((f) => (isFor(f, location, child) ? { ...f, ...cartNow(), owner: owner || f.owner, paying } : paying === 'card' && f.paying === 'card' ? { ...f, paying: undefined } : f)));
}
export const forgetForm = (form: SavedForm) => write(savedForms().filter((f) => !isFor(f, form.location, form.contact.childName)));
export const forgetCardForm = () => write(savedForms().filter((f) => f.paying !== 'card'));

/** On to the next student. Only when this one's weeks are still in the cart, so nobody is counted twice. */
export function startNextStudent() {
  if (!CartManager.getCartCount()) return;
  const { total, done } = readChildCount();
  saveChildCount({ total, done: done + 1 });
  CartManager.clearCart();
}
/** Their Zelle payment came in, so the form and its cart are done with. */
export function finishZelleForm(id: string) {
  const form = savedForms().find((f) => typeof f.paying === 'object' && f.paying.zelle === id);
  if (!form) return;
  if (cartIs(form)) startNextStudent();
  forgetForm(form);
}
/** Paid for while this page was closed. */
export function forgetBookedForms(campers: DashboardCamper[]) {
  for (const form of savedForms()) {
    const has = campers.find((c) => sameName(c.name, form.contact.childName))?.enrollments.map((e) => e.weekId) ?? [];
    if (!form.items.every((i) => has.includes(i.weekId))) continue;
    if (cartIs(form)) CartManager.clearCart();
    forgetForm(form);
  }
}

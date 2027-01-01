/** Shapes shared by the admin page and server/admin-routes.ts. */
import type { HealthAnswers } from "./parent-forms";
import { isShown } from "./site-settings";

export const OWNER_EMAIL = "theacappellaworkshop@gmail.com";

export type AdminPerson = {
  id: string; email: string; name: string;
  /** "Google", "Email" */
  signsInWith: string[];
  joinedAt: string; lastSignInAt: string | null; confirmed: boolean; isAdmin: boolean;
};

export type AdminWeek = {
  weekId: string; label: string; location: string; season: number | null;
  paidCents: number; dueCents: number;
  /** "form_only": filled in the registration form, but no payment is on record. */
  status: "paid" | "deposit" | "form_only";
  /** The tracker sheet says FULL PAID, but only a card deposit is on record. */
  sheetSaysPaid?: boolean;
  /** What the expenses sheet has on this week's tab. `movedTo`: they're on another week's tab. */
  onSheet?: { status: string; method: string; movedTo?: string; movedToId?: string };
  /** Promo code used at checkout. */
  code?: string;
  signedUpAt: string | null;
};

export type AdminStudent = {
  id: string; name: string; emails: string[]; signedUpAt: string | null; weeks: AdminWeek[];
  /** When a parent was last emailed about forms or money. */
  remindedAt?: string | null;
  /** How many reminder emails about this student have gone out this summer. */
  reminders?: number;
  /** Null until the parent signs in: only then can they fill the forms in on the site. */
  account: { parentName: string; health: HealthAnswers | null; questionnaireDone: boolean; formsDone: number; formsAsked: number } | null;
};

export type AdminStudents = { students: AdminStudent[]; sheetLoaded: boolean; checkedAt: string };

/** `waiting`: parents due a reminder now. `room`: how many can go out tonight. */
export type AdminReminders = { waiting: number; room: number | null; problem: string | null };

/** The expenses sheet. `account`: the address it's shared with. `on` is false away from the live site, or with no key. */
export type AdminExpenses = { on: boolean; account: string | null; hasSheet: boolean; at: string | null; problem: string | null; notes: string[] };

export type AdminLink = { title: string; note: string; url: string };
export type AdminLinks = { tools: AdminLink[] };

export type ProblemKind = "page" | "connection" | "server" | "signin" | "payment" | "form" | "email";
export type AdminProblem = {
  fingerprint: string; kind: ProblemKind; message: string; detail: string; page: string;
  people: string[]; browsers: string[]; times: number; firstSeen: string; lastSeen: string; fixed: boolean; isTest: boolean;
};

export type EditKind = "text" | "image" | "link";
export type SiteEdit = { page: string; kind: EditKind; original: string; value: string };
export type SiteEditRow = SiteEdit & { updatedBy: string; updatedAt: string };

/** Pages whose words and pictures can be edited. Checkout and account pages aren't. */
export const EDITABLE_PAGES: { path: string; name: string }[] = [
  { path: "/", name: "Home" },
  { path: "/about", name: "About Us" },
  { path: "/staff", name: "Teachers & TAs" },
  { path: "/gallery", name: "Gallery" },
  { path: "/faq", name: "FAQ" },
  ...(isShown("newton-wellesley") ? [{ path: "/newton", name: "Newton home" }] : []),
  ...(isShown("wayland") ? [{ path: "/wayland", name: "Wayland home" }] : []),
];
/** The top bar and footer, which every page shares. */
export const EVERY_PAGE = "all";

export const pageName = (page: string) =>
  page === EVERY_PAGE ? "Top bar and footer" : EDITABLE_PAGES.find((p) => p.path === page)?.name ?? page;

export const EMAIL_PATTERN = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Links an edit may point to: a web address or an email. Nothing that can run code. */
export function safeLink(value: string): string | null {
  const v = value.trim();
  if (/^mailto:/i.test(v)) return EMAIL_PATTERN.test(v.slice(7)) ? v : null;
  if (EMAIL_PATTERN.test(v)) return `mailto:${v}`;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

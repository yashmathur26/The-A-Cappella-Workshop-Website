import express, { type Express } from "express";
import type Stripe from "stripe";
import { loadEveryone } from "./admin-data";
import { sameOrigin } from "./auth";
import type { SignupPerson } from "./balance";
import { sendRawEmail } from "./brevo";
import { isAccountPreview } from "./preview-accounts";
import { limitPerVisitor } from "./rate-limit";
import { foundEmail, siteAddress } from "./reminders";

const HOUR = 60 * 60_000;
/** These share the daily email limit with sign-in codes. */
const MAX_A_DAY = 30;
const MAX_A_DAY_PER_CHILD = 3;

// --- Matching names ------------------------------------------------------

const wordsOf = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’`.]/g, "").split(/[^a-z0-9\u00c0-\uffff]+/).filter(Boolean);

/** Letters added, dropped, changed or swapped to turn one word into the other. */
function typos(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** 0 is the same word, Infinity a different one. Short names get no slack: Ava and Ada are two people. */
function wordCost(a: string, b: string): number {
  if (a === b) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const n = typos(a, b);
  if (n <= (short.length >= 8 ? 2 : long.length >= 4 ? 1 : 0)) return n;
  return short.length >= 3 && long.startsWith(short) ? 1.5 : Infinity; // Sam, Samantha
}

/** How far apart two full names are, ignoring order and middle names. First and last must both match. */
export function nameCost(typed: string, actual: string): number {
  const a = wordsOf(typed), b = wordsOf(actual);
  if (a.length < 2 || b.length < 2) return Infinity;
  const [fewer, more] = a.length <= b.length ? [a, [...b]] : [b, [...a]];
  let total = 0;
  for (const word of fewer) {
    const costs = more.map((m) => wordCost(word, m));
    const best = Math.min(...costs);
    total += best;
    if (best === Infinity) break;
    more.splice(costs.indexOf(best), 1);
  }
  // "Mary Ann Lee" and "Maryann Lee"
  return a.join("") === b.join("") ? Math.min(total, 0.5) : total;
}

/**
 * The emails on the one sign-up that fits both names, or none. When two
 * families fit about equally well it's a guess, so nobody is emailed.
 */
export function findSignup(people: SignupPerson[], child: string, parent: string): { child: string; emails: string[] } | null {
  const fits = people
    .map((p) => ({ ...p, cost: nameCost(child, p.child) + Math.min(...p.parents.map((name) => nameCost(parent, name)), Infinity) }))
    .filter((p) => p.cost <= 3 && p.emails.length > 0)
    .sort((a, b) => a.cost - b.cost);
  if (!fits.length) return null;

  const key = (name: string) => wordsOf(name).join(" ");
  const best = fits[0];
  const emails = new Set(best.emails);
  // The same child's other records: a card payment and a row on the sheet.
  const same = fits.filter((p) => nameCost(p.child, best.child) === 0 || (p.emails.some((e) => emails.has(e)) && nameCost(p.child, best.child) <= 1));
  for (const p of same) for (const e of p.emails) emails.add(e);
  // A sibling under the same email isn't a rival: the answer goes to the same inbox.
  const rivals = fits.filter((p) => !p.emails.some((e) => emails.has(e)));
  if (rivals.some((p) => p.cost - best.cost < 1)) return null;
  return { child: key(best.child), emails: Array.from(emails) };
}

// --- The page's request --------------------------------------------------

/**
 * For parents who don't remember which email they signed up with. The answer
 * goes to that inbox and never to the page, which says the same thing whether
 * or not there was a match.
 */
export function registerFindSignup(app: Express, stripe: Stripe | null) {
  const asked = new Map<string, number[]>();
  let sentAt: number[] = [];

  async function tellParents(childName: string, parentName: string) {
    if (!stripe || isAccountPreview()) return;
    const { data } = await loadEveryone(stripe, false);
    const match = findSignup(data.people, childName, parentName);
    if (!match) return;
    // Only emails whose account will actually show a sign-up.
    const onRecord = new Set(data.results.filter((r) => r.history.length > 0).map((r) => r.parentEmail));
    const emails = match.emails.filter((e) => onRecord.has(e));

    const now = Date.now();
    const recent = (asked.get(match.child) ?? []).filter((t) => now - t < 24 * HOUR);
    if (!emails.length || recent.length >= MAX_A_DAY_PER_CHILD || recent.some((t) => now - t < HOUR)) return;
    asked.set(match.child, [...recent, now]);

    sentAt = sentAt.filter((t) => now - t < 24 * HOUR);
    for (const email of emails) {
      if (sentAt.length >= MAX_A_DAY) return console.warn("[find-signup] daily limit reached");
      // Real families: never emailed from someone's computer.
      if (process.env.NODE_ENV !== "production") { console.log("[find-signup] match found; no email is sent from localhost"); continue; }
      sentAt.push(now);
      const { subject, html } = foundEmail(email, siteAddress() || "https://www.theacappellaworkshop.com");
      await sendRawEmail(email, subject, html);
    }
  }

  const limit = limitPerVisitor(6, 15, "Too many tries. Please wait 15 minutes, or write to theacappellaworkshop@gmail.com.");
  app.post("/api/find-signup", limit, sameOrigin, express.json({ limit: "2kb" }), (req, res) => {
    const read = (value: unknown) => String(value ?? "").trim().slice(0, 100);
    const child = read(req.body?.childName), parent = read(req.body?.parentName);
    if (wordsOf(child).length < 2) return res.status(400).json({ message: "Enter the student's first and last name." });
    if (wordsOf(parent).length < 2) return res.status(400).json({ message: "Enter the parent's first and last name." });
    res.json({ ok: true }); // answered first, so the wait gives nothing away
    tellParents(child, parent).catch((err) => console.error("[find-signup]", err instanceof Error ? err.message : err));
  });
}

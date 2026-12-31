import { EDITABLE_PAGES, EVERY_PAGE, safeLink, type EditKind, type SiteEdit } from "@shared/admin";
import type { PublicSettings } from "@shared/site-settings";
import { putSettings } from "./season";

/**
 * Puts the changes made in the admin page onto the site. Every edit is stored
 * against what the code originally shows, so pages don't need any special
 * markup: as React draws text, pictures and links, this swaps in the edited
 * version before the browser paints. Only values change; React's own elements
 * are never added, moved or removed.
 *
 * Add data-no-edit to anything that must always show the real value.
 */

type Item = { page: string; kind: EditKind; original: string; value: string; nodes: Text[]; el: HTMLElement };

const edits = new Map<string, string>();
const keyOf = (page: string, kind: EditKind, original: string) => `${page}|${kind}|${original}`;

/** What React last drew for each text or attribute, and what we put there instead. */
const texts = new WeakMap<Text, { raw: string; shown: string }>();
const attrs = new WeakMap<Element, { raw: string; shown: string }>();

const pagePaths = new Set(EDITABLE_PAGES.map((p) => p.path));
export function currentPage(): string | null {
  const path = window.location.pathname.replace(/(.)\/$/, "$1");
  const page = path === "/teachers" ? "/staff" : path;
  return pagePaths.has(page) ? page : null;
}

function pageOf(el: Element): string | null {
  if (el.closest("[data-no-edit], script, style, textarea, select, iframe, form, svg")) return null;
  return el.closest("nav, footer") ? EVERY_PAGE : currentPage();
}

/** "hero" from /assets/hero-B3dk29xA.jpg or /@fs/…/hero.jpg, so an edit survives a rebuild. */
function pictureName(src: string): string {
  if (/^(data|blob):/.test(src)) return "";
  const file = decodeURIComponent(src.split(/[?#]/)[0].split("/").pop() ?? "").replace(/\.\w+$/, "");
  return import.meta.env.PROD ? file.replace(/-[\w-]{8}$/, "") : file;
}

function textRuns(el: Element): Text[][] {
  const runs: Text[][] = [];
  let run: Text[] = [];
  el.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) run.push(n as Text);
    else if (run.length) { runs.push(run); run = []; }
  });
  if (run.length) runs.push(run);
  return runs;
}

function updateText(nodes: Text[], el: HTMLElement, page: string): Item | null {
  const raws = nodes.map((n) => {
    const known = texts.get(n);
    return known && known.shown === n.data ? known.raw : n.data;
  });
  const whole = raws.join("");
  const original = whole.replace(/\s+/g, " ").trim();
  if (!/[A-Za-z0-9\u00C0-\uFFFF]/.test(original)) return null;
  const value = edits.get(keyOf(page, "text", original));
  nodes.forEach((n, i) => {
    const shown = value === undefined ? raws[i] : i > 0 ? "" : whole.match(/^\s*/)![0] + value + whole.match(/\s*$/)![0];
    texts.set(n, { raw: raws[i], shown });
    if (n.data !== shown) n.data = shown;
  });
  return { page, kind: "text", original, value: value ?? original, nodes, el };
}

function updateAttr(el: HTMLElement, page: string): Item | null {
  const kind = el.tagName === "IMG" ? "image" : "link";
  const name = kind === "image" ? "src" : "href";
  const now = el.getAttribute(name) ?? "";
  const known = attrs.get(el);
  const raw = known && known.shown === now ? known.raw : now;
  if (kind === "link" && !/^(https?:|mailto:)/i.test(raw)) return null;
  const original = kind === "image" ? pictureName(raw) : raw;
  if (!original) return null;
  const value = edits.get(keyOf(page, kind, original));
  const shown = value === undefined ? raw : kind === "link" ? safeLink(value) ?? raw : value;
  attrs.set(el, { raw, shown });
  if (now !== shown) el.setAttribute(name, shown);
  return { page, kind, original, value: shown, nodes: [], el };
}

function updateElement(el: Element): Item[] {
  const page = pageOf(el);
  if (!page || !(el instanceof HTMLElement)) return [];
  const items = textRuns(el).map((run) => updateText(run, el, page));
  if (el.matches("img, a[href]")) items.push(updateAttr(el, page));
  return items.filter((i): i is Item => i !== null);
}

const root = () => document.getElementById("root")!;

/** Bring everything on screen up to date, and list what can be edited. */
export function refresh(): Item[] {
  return Array.from(root().querySelectorAll("*")).flatMap(updateElement);
}

let observer: MutationObserver | null = null;
export function watch() {
  if (observer) return;
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") updateElement(r.target as Element);
      else if (r.type === "characterData") r.target.parentElement && updateElement(r.target.parentElement);
      else {
        updateElement(r.target as Element);
        r.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          updateElement(n);
          n.querySelectorAll("*").forEach(updateElement);
        });
      }
    }
  });
  observer.observe(root(), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["src", "href"] });
  refresh();
}

/** Show a value now without saving it. Null shows the original. Returns what was there before. */
export function show(page: string, kind: EditKind, original: string, value: string | null): string | null {
  const key = keyOf(page, kind, original);
  const before = edits.get(key) ?? null;
  if (value === null) edits.delete(key);
  else edits.set(key, value);
  watch();
  refresh();
  return before;
}
export const isEdited = (page: string, kind: EditKind, original: string) => edits.has(keyOf(page, kind, original));

/** What sits under the pointer, if it can be edited. */
export function itemAt(x: number, y: number): Item | null {
  const under = document.elementsFromPoint(x, y).filter((el) => root().contains(el));
  const top = under[0];
  if (!top) return null;
  const nearest = (items: Item[]) => items.find((i) => i.nodes.some((n) => {
    const range = document.createRange();
    range.selectNodeContents(n);
    return Array.from(range.getClientRects()).some((b) => x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 4 && y <= b.bottom + 4);
  }));
  const words = (el: Element) => updateElement(el).filter((i) => i.kind === "text");
  // Words directly under the pointer, then the label of a button or link.
  const own = words(top);
  const label = top.closest("a, button");
  const text = nearest(own) ?? own[0] ?? (label ? [label, ...Array.from(label.querySelectorAll("*"))].flatMap(words)[0] : undefined);
  if (text) return text;
  // Then a picture, even one behind a colour fade or a title.
  for (const el of under) if (el.tagName === "IMG") return updateElement(el).find((i) => i.kind === "image") ?? null;
  return null;
}

/** The web or email address an item links to, if it has one. */
export function linkOf(item: Item): Item | null {
  const a = item.el.closest<HTMLElement>("a[href]");
  return a ? updateElement(a).find((i) => i.kind === "link") ?? null : null;
}

export type { Item };

/** Loads saved edits, and the weeks, prices and lists from the admin page. Waits briefly so visitors don't see the old words first. */
export async function loadEdits(): Promise<void> {
  let asked = Date.now();
  let had = "";
  const ask = (): Promise<{ edits: SiteEdit[]; settings: PublicSettings } | null> =>
    fetch(`${import.meta.env.VITE_API_BASE_URL || ""}/api/site-content`).then((r) => (r.ok ? r.json() : null));
  // Back on a tab left open: weeks and prices may have changed since.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - asked < 10_000) return;
    asked = Date.now();
    ask().then((site) => {
      const now = JSON.stringify(site?.settings ?? "");
      if (!site?.settings || now === had) return;
      had = now;
      putSettings(site.settings);
    }).catch(() => { /* keep what's there */ });
  });
  const load = ask()
    .then((site) => {
      if (!site?.settings) return;
      had = JSON.stringify(site.settings);
      putSettings(site.settings);
      for (const e of site.edits) edits.set(keyOf(e.page, e.kind, e.original), e.value);
      if (edits.size) watch();
    })
    .catch(() => { /* show the original site */ });
  await Promise.race([load, new Promise((done) => setTimeout(done, 700))]);
}

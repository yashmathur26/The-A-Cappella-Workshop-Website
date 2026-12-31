import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus } from "lucide-react";
import { EDITABLE_PAGES, EMAIL_PATTERN, EVERY_PAGE } from "@shared/admin";
import { FormError } from "@/components/ui/field";
import { useLocation as useCampLocation } from "@/contexts/LocationContext";
import { api } from "@/lib/session";
import { currentPage, isEdited, itemAt, linkOf, refresh, show, watch, type Item } from "@/lib/site-content";
import { uploadPicture } from "@/lib/upload-picture";
import { stopEditing } from "@/lib/edit-mode";

type Target = Pick<Item, "page" | "kind" | "original">;
type Change = Target & { value: string | null };
type Open = { item: Item; link: Item | null; count: number; start: string; startLink: string };

const plainLink = (href: string) => href.replace(/^mailto:/i, "");
const save = (c: Change) => api<{ value: string | null }>("POST", "/api/admin/edits", { page: c.page, kind: c.kind, original: c.original, value: c.value });
const put = (c: Change) => show(c.page, c.kind, c.original, c.value);

/** Click any words or picture on the real page to change it. Admins only; the server checks every save. */
export default function SiteEditor() {
  const [location, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [hover, setHover] = useState<{ box: DOMRect; label: string } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [words, setWords] = useState("");
  const [link, setLink] = useState("");
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ text: string; undo: Change[] } | null>(null);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => { watch(); }, []);

  const cancel = () => {
    const o = openRef.current;
    if (!o) return;
    // Take back whatever was being tried out.
    const undo = (i: Item, was: boolean, value: string) => put({ page: i.page, kind: i.kind, original: i.original, value: was ? value : null });
    undo(o.item, wasEdited.current.item, o.item.value);
    if (o.link) undo(o.link, wasEdited.current.link, o.link.value);
    setOpen(null);
  };
  const wasEdited = useRef({ item: false, link: false });

  const pick = (item: Item) => {
    cancel();
    const l = linkOf(item);
    wasEdited.current = { item: isEdited(item.page, item.kind, item.original), link: Boolean(l && isEdited(l.page, "link", l.original)) };
    const count = refresh().filter((i) => i.page === item.page && i.kind === item.kind && i.original === item.original).length;
    setWords(item.kind === "text" ? item.value : "");
    setLink(l ? plainLink(l.value) : "");
    setPhoto(null);
    setError("");
    setSaved(null);
    setOpen({ item, link: l, count, start: item.value, startLink: l ? plainLink(l.value) : "" });
  };

  useEffect(() => {
    const ours = (e: Event) => e.target instanceof Element && Boolean(e.target.closest("#site-editor"));
    const move = (e: PointerEvent) => {
      const item = ours(e) ? null : itemAt(e.clientX, e.clientY);
      if (!item) return setHover(null);
      const range = document.createRange();
      if (item.nodes.length) { range.setStartBefore(item.nodes[0]); range.setEndAfter(item.nodes[item.nodes.length - 1]); }
      setHover({ box: item.nodes.length ? range.getBoundingClientRect() : item.el.getBoundingClientRect(), label: item.kind === "image" ? "Change picture" : "Change words" });
    };
    const click = (e: MouseEvent) => {
      if (ours(e)) return;
      // FAQ questions still open, so the answers underneath can be reached.
      const folds = e.target instanceof Element && e.target.closest("[aria-expanded]");
      if (!folds) { e.preventDefault(); e.stopPropagation(); }
      const item = itemAt(e.clientX, e.clientY);
      if (item) pick(item);
    };
    const clear = () => setHover(null);
    document.addEventListener("pointermove", move);
    document.addEventListener("click", click, true);
    window.addEventListener("scroll", clear, true);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("click", click, true);
      window.removeEventListener("scroll", clear, true);
    };
  }, []);

  // The Newton and Wayland pages switch the whole site to that location; shared pages go back to the main one.
  const { setLocation } = useCampLocation();
  useEffect(() => {
    cancel();
    setHover(null);
    setSaved(null);
    if (!/^\/(newton|wayland)/.test(location)) setLocation("lexington");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);
  useEffect(() => { if (open) panel.current?.querySelector<HTMLElement>("textarea, [data-first]")?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const typeWords = (value: string) => {
    setWords(value);
    if (!open) return;
    // An address written out on the page and the link behind it change together.
    if (open.link && plainLink(open.link.value) === open.start && EMAIL_PATTERN.test(value.trim())) setLink(value.trim());
    put({ ...open.item, value: value.trim() || open.start });
  };

  const run = async (changes: Change[], message: string) => {
    setBusy(true);
    setError("");
    const undo: Change[] = [];
    try {
      for (const c of changes) {
        const { value } = await save(c);
        const isLink = c.kind === "link";
        const before = open ? (isLink ? { was: wasEdited.current.link, value: open.link!.value } : { was: wasEdited.current.item, value: open.item.value }) : null;
        put({ ...c, value });
        undo.push({ page: c.page, kind: c.kind, original: c.original, value: before?.was ? before.value : null });
      }
      setOpen(null);
      setSaved({ text: message, undo });
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/edits"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!open) return;
    const changes: Change[] = [];
    if (open.item.kind === "image") {
      if (!photo) return setError("Choose a picture first.");
      setBusy(true);
      setError("");
      try {
        changes.push({ ...open.item, value: await uploadPicture(photo.file) });
      } catch (err) {
        setBusy(false);
        return setError(err instanceof Error ? err.message : "That picture couldn't be uploaded. Please try again.");
      }
    } else {
      if (!words.trim()) return setError("This can't be empty.");
      if (words.trim() !== open.start) changes.push({ ...open.item, value: words.trim() });
    }
    if (open.link && link.trim() !== open.startLink) changes.push({ ...open.link, value: link.trim() });
    if (!changes.length) return cancel();
    await run(changes, "Saved. It's on the website now.");
  };

  const putBack = () => {
    if (!open) return;
    const changes: Change[] = [];
    if (wasEdited.current.item) changes.push({ ...open.item, value: null });
    if (open.link && wasEdited.current.link) changes.push({ ...open.link, value: null });
    void run(changes, "The original is back.");
  };

  const undo = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      for (const c of saved.undo) { await save(c); put(c); }
      setSaved({ text: "Undone.", undo: [] });
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/edits"] });
    } catch (err) {
      setSaved({ text: err instanceof Error ? err.message : "Couldn't undo. Please try again.", undo: saved.undo });
    } finally {
      setBusy(false);
    }
  };

  const page = currentPage();
  const image = open?.item.kind === "image";
  const inputClass = "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";

  return (
    <div id="site-editor">
      {hover && !open && (
        <div aria-hidden className="pointer-events-none fixed z-[60] rounded border-2 border-[#f5a300]" style={{ left: hover.box.left - 6, top: hover.box.top - 4, width: hover.box.width + 12, height: hover.box.height + 8 }}>
          <span className="absolute left-0 top-0 whitespace-nowrap rounded-br bg-[#f5a300] px-2 text-sm font-bold text-ink">{hover.label}</span>
        </div>
      )}

      {open && (
        <div ref={panel} role="dialog" aria-label={image ? "Change picture" : "Change words"} onKeyDown={(e) => e.key === "Escape" && cancel()}
          className="fixed inset-x-0 bottom-[68px] z-[70] max-h-[75vh] overflow-y-auto rounded-t-xl border border-line bg-white p-5 shadow-2xl sm:inset-x-auto sm:bottom-24 sm:right-6 sm:w-[420px] sm:rounded-xl">
          <h2 className="text-xl font-black text-brand">{image ? "Change picture" : "Change words"}</h2>
          {image ? (
            <div className="mt-4">
              <img src={photo?.url ?? open.item.value} alt="" className="max-h-56 w-full rounded-lg bg-mist object-contain" />
              <label data-first tabIndex={-1} className="btn btn-line mt-4 w-full cursor-pointer focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2">
                <ImagePlus size={20} aria-hidden /> {photo ? "Choose a different one" : "Choose a new picture"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const url = URL.createObjectURL(file);
                    setPhoto({ file, url });
                    setError("");
                    put({ ...open.item, value: url });
                  }} />
              </label>
            </div>
          ) : (
            <textarea aria-label="Words" value={words} onChange={(e) => typeWords(e.target.value)} maxLength={5000}
              rows={Math.min(9, Math.max(2, Math.ceil(words.length / 38)))} className={`${inputClass} mt-4`} />
          )}
          {open.link && (
            <label className="mt-4 block">
              <span className="mb-1.5 block font-bold">{/^mailto:/i.test(open.link.value) ? "Clicking it emails" : "Clicking it opens"}</span>
              <input value={link} onChange={(e) => setLink(e.target.value)} className={inputClass} maxLength={500} />
            </label>
          )}
          {!image && /\$\s?\d/.test(open.start) && <p className="mt-3 rounded-lg bg-mist px-3 py-2 text-base">This changes the words only. To change what checkout charges, use that summer's Weeks &amp; prices on the admin page.</p>}
          {open.item.page === EVERY_PAGE
            ? <p className="mt-3 text-base">This shows on every page.</p>
            : open.count > 1 && <p className="mt-3 text-base">This appears in {open.count} places on this page. All of them will change.</p>}
          {error && <div className="mt-4"><FormError>{error}</FormError></div>}
          <div className="mt-5 flex gap-3">
            <button type="button" onClick={() => void submit()} disabled={busy} className="btn flex-1 !px-4 !py-3">{busy ? "Saving…" : "Save to website"}</button>
            <button type="button" onClick={cancel} disabled={busy} className="btn btn-line !px-4 !py-3">Cancel</button>
          </div>
          {(wasEdited.current.item || wasEdited.current.link) && (
            <button type="button" onClick={putBack} disabled={busy} className="mt-3 w-full py-2 font-bold text-brand underline">Put back the original</button>
          )}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-[65] border-t-4 border-[#f5a300] bg-white shadow-[0_-4px_20px_rgb(0_0_0/0.12)]">
        <div className="wrap flex h-16 items-center gap-3 sm:gap-5">
          <label className="flex items-center gap-2">
            <span className="hidden font-bold sm:inline">Editing</span>
            <select aria-label="Page to edit" value={page ?? ""} onChange={(e) => { cancel(); navigate(e.target.value); }} className="h-10 rounded-lg border border-line bg-white px-2 text-base font-bold text-brand">
              {!page && <option value="">Choose a page</option>}
              {EDITABLE_PAGES.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
            </select>
          </label>
          <p role="status" className="min-w-0 flex-1 text-base leading-tight">
            {saved
              ? <><strong>{saved.text}</strong>{saved.undo.length > 0 && <button type="button" onClick={() => void undo()} disabled={busy} className="ml-3 font-bold text-brand underline">Undo</button>}</>
              : <span className="hidden sm:inline">{page ? "Click any words or picture to change it." : "This page can't be edited. Choose another one."}</span>}
          </p>
          <button type="button" onClick={() => { cancel(); stopEditing(); navigate("/admin?tab=website"); }} className="btn !px-5 !py-2.5">Done</button>
        </div>
      </div>
      <div className="h-16" aria-hidden />
    </div>
  );
}

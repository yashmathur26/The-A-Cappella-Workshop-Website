import { useState } from "react";
import type { FaqSetting, GallerySetting, StaffPerson, StaffSetting } from "@shared/site-settings";
import { FormError } from "@/components/ui/field";
import { DEFAULT_GALLERY, galleryPhoto } from "@/lib/gallery";
import { DEFAULT_STAFF, staffPhoto } from "@/lib/staff-roster";
import { uploadPicture } from "@/lib/upload-picture";
import { useSave, useSettings } from "./settings";
import { inputClass, Load } from "./ui";

const label = "mb-1.5 block font-bold";
const textButton = "py-1 font-bold text-brand underline disabled:opacity-40";

const replace = <T,>(list: T[], i: number, item: T) => list.map((x, n) => (n === i ? item : x));
const without = <T,>(list: T[], i: number) => list.filter((_, n) => n !== i);
function moveUp<T>(list: T[], i: number) {
  const next = [...list];
  [next[i - 1], next[i]] = [next[i], next[i - 1]];
  return next;
}

/** A list being changed, with its own save button. Nothing reaches the website until it's pressed. */
function Draft<K extends "staff" | "gallery" | "faq", T>({ name, saved, isCustom, children }: {
  name: K; saved: T; isCustom: boolean; children: (value: T, set: (next: T) => void) => React.ReactNode;
}) {
  const { save, busy, error } = useSave(name);
  const [draft, setDraft] = useState<T | null>(null);
  const [done, setDone] = useState("");
  const dirty = draft !== null;
  const send = async (value: T | null, message: string) => {
    if (await save(value as any)) { setDraft(null); setDone(message); }
  };
  return (
    <div>
      {children(draft ?? saved, (next) => { setDraft(next); setDone(""); })}
      {error && <div className="mt-6"><FormError>{error}</FormError></div>}
      <div className={`mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 ${dirty ? "sticky bottom-0 border-t border-line bg-white py-4" : ""}`}>
        {dirty && <button type="button" disabled={busy} onClick={() => void send(draft, "Saved. It's on the website now.")} className="btn !px-5 !py-3">{busy ? "Saving…" : "Save to website"}</button>}
        {dirty && <button type="button" disabled={busy} onClick={() => setDraft(null)} className={textButton}>Cancel</button>}
        {!dirty && isCustom && <button type="button" disabled={busy} onClick={() => window.confirm("Put back the original list? Your changes to it will be lost.") && void send(null, "The original is back.")} className={textButton}>Put back the original</button>}
        <p role="status" className="font-bold text-emerald-800">{done}</p>
      </div>
    </div>
  );
}

function PicturePicker({ text, onPick }: { text: string; onPick: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <label className={`${textButton} inline-block cursor-pointer focus-within:outline focus-within:outline-[3px]`}>
        {busy ? "Uploading…" : text}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className="sr-only" onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try { onPick(await uploadPicture(file)); } catch (err) { setError(err instanceof Error ? err.message : "That picture couldn't be uploaded."); } finally { setBusy(false); }
        }} />
      </label>
      {error && <FormError>{error}</FormError>}
    </>
  );
}

function PeopleList({ title, people, set }: { title: string; people: StaffPerson[]; set: (next: StaffPerson[]) => void }) {
  return (
    <div className="mt-6">
      <h4 className="font-bold">{title}</h4>
      <ul className="mt-2 space-y-3">
        {people.map((p, i) => (
          <li key={i} className="flex items-center gap-4">
            {staffPhoto(p) ? <img src={staffPhoto(p)} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" /> : <span className="h-16 w-16 shrink-0 rounded-lg bg-mist-deep" />}
            <div className="min-w-0 flex-1">
              <input aria-label="Name" value={p.name} placeholder="Name" onChange={(e) => set(replace(people, i, { ...p, name: e.target.value }))} className={inputClass} />
              <div className="flex flex-wrap gap-x-5">
                <PicturePicker text={staffPhoto(p) ? "Change picture" : "Add picture"} onPick={(photo) => set(replace(people, i, { ...p, photo }))} />
                {i > 0 && <button type="button" onClick={() => set(moveUp(people, i))} className={textButton}>Move up</button>}
                <button type="button" onClick={() => set(without(people, i))} className={textButton}>Remove</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => set([...people, { name: "" }])} className={`mt-2 ${textButton}`}>Add a person</button>
    </div>
  );
}

export function StaffList() {
  return (
    <Load query={useSettings()} what="staff">
      {({ staff }) => (
        <Draft<"staff", StaffSetting> name="staff" saved={staff.value ?? DEFAULT_STAFF} isCustom={staff.value !== null}>
          {(groups, set) => (
            <>
              {groups.map((g, i) => {
                const change = (c: Partial<typeof g>) => set(replace(groups, i, { ...g, ...c }));
                return (
                  <section key={i} className="mb-6 rounded-lg border border-line p-5 sm:p-6">
                    <div className="grid gap-4 sm:grid-cols-3">
                      <label><span className={label}>Title</span><input value={g.title} onChange={(e) => change({ title: e.target.value })} className={inputClass} /></label>
                      <label><span className={label}>Dates</span><input value={g.dates} onChange={(e) => change({ dates: e.target.value })} className={inputClass} /></label>
                      <label><span className={label}>Place</span><input value={g.venue} onChange={(e) => change({ venue: e.target.value })} className={inputClass} /></label>
                    </div>
                    <div className="grid gap-x-12 lg:grid-cols-2">
                      <PeopleList title="Teachers" people={g.teachers} set={(teachers) => change({ teachers })} />
                      <PeopleList title="TAs" people={g.tas} set={(tas) => change({ tas })} />
                    </div>
                    <div className="mt-5 flex gap-5 border-t border-line pt-3">
                      {i > 0 && <button type="button" onClick={() => set(moveUp(groups, i))} className={textButton}>Move this week up</button>}
                      <button type="button" onClick={() => set(without(groups, i))} className={textButton}>Remove this week</button>
                    </div>
                  </section>
                );
              })}
              <button type="button" onClick={() => set([...groups, { title: `Week ${groups.length + 1}`, dates: "", venue: "", teachers: [], tas: [] }])} className="btn btn-line !px-5 !py-3">Add a week of staff</button>
            </>
          )}
        </Draft>
      )}
    </Load>
  );
}

export function GalleryList() {
  return (
    <Load query={useSettings()} what="gallery">
      {({ gallery }) => (
        <Draft<"gallery", GallerySetting> name="gallery" saved={gallery.value ?? DEFAULT_GALLERY} isCustom={gallery.value !== null}>
          {({ photos, videos }, set) => (
            <>
              <h3 className="text-xl font-black text-brand">Photos</h3>
              <ul className="mt-3 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {photos.map((p, i) => (
                  <li key={i}>
                    <img src={galleryPhoto(p)} alt="" className="aspect-[4/3] w-full rounded-lg object-cover" />
                    <input aria-label="What's in the photo" value={p.alt} placeholder="What's in it, for people who can't see it" onChange={(e) => set({ videos, photos: replace(photos, i, { ...p, alt: e.target.value }) })} className={`${inputClass} mt-2`} />
                    <div className="flex gap-5">
                      {i > 0 && <button type="button" onClick={() => set({ videos, photos: moveUp(photos, i) })} className={textButton}>Move earlier</button>}
                      <button type="button" onClick={() => set({ videos, photos: without(photos, i) })} className={textButton}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-3"><PicturePicker text="Add a photo" onPick={(photo) => set({ videos, photos: [...photos, { photo, alt: "" }] })} /></div>

              <h3 className="mt-10 text-xl font-black text-brand">Videos</h3>
              <ul className="mt-3 space-y-6">
                {videos.map((v, i) => {
                  const change = (c: Partial<typeof v>) => set({ photos, videos: replace(videos, i, { ...v, ...c }) });
                  return (
                    <li key={i} className="rounded-lg border border-line p-5">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label><span className={label}>Title</span><input value={v.title} onChange={(e) => change({ title: e.target.value })} className={inputClass} /></label>
                        <label><span className={label}>YouTube link</span><input value={v.url} onChange={(e) => change({ url: e.target.value })} placeholder="Leave empty for coming soon" className={inputClass} /></label>
                        <label className="sm:col-span-2"><span className={label}>Description</span><input value={v.description} onChange={(e) => change({ description: e.target.value })} className={inputClass} /></label>
                      </div>
                      <div className="mt-3 flex gap-5">
                        {i > 0 && <button type="button" onClick={() => set({ photos, videos: moveUp(videos, i) })} className={textButton}>Move up</button>}
                        <button type="button" onClick={() => set({ photos, videos: without(videos, i) })} className={textButton}>Remove</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <button type="button" onClick={() => set({ photos, videos: [...videos, { title: "", description: "", url: "" }] })} className={`mt-3 ${textButton}`}>Add a video</button>
            </>
          )}
        </Draft>
      )}
    </Load>
  );
}

export function FaqList() {
  return (
    <Load query={useSettings()} what="questions">
      {({ faq }) => (
        <Draft<"faq", FaqSetting> name="faq" saved={faq.value} isCustom={false}>
          {(items, set) => (
            <>
              <ul className="space-y-6">
                {items.map((q, i) => (
                  <li key={i} className="rounded-lg border border-line p-5">
                    <label><span className={label}>Question</span><input value={q.question} onChange={(e) => set(replace(items, i, { ...q, question: e.target.value }))} className={inputClass} /></label>
                    <label className="mt-4 block"><span className={label}>Answer</span><textarea rows={4} value={q.answer} onChange={(e) => set(replace(items, i, { ...q, answer: e.target.value }))} className={`${inputClass} !h-auto py-2.5`} /></label>
                    <div className="mt-3 flex gap-5">
                      {i > 0 && <button type="button" onClick={() => set(moveUp(items, i))} className={textButton}>Move up</button>}
                      <button type="button" onClick={() => set(without(items, i))} className={textButton}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => set([...items, { question: "", answer: "" }])} className="btn btn-line mt-5 !px-5 !py-3">Add a question</button>
            </>
          )}
        </Draft>
      )}
    </Load>
  );
}

import { createHash, randomUUID } from "crypto";
import type { SiteEdit, SiteEditRow } from "@shared/admin";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

/** Words, pictures and links changed from the admin page. Kept in memory while Supabase isn't connected. */
const memory = new Map<string, SiteEditRow>();
const memoryImages = new Map<string, { type: string; data: Buffer }>();
const BUCKET = "site-images";

let cache: { rows: SiteEditRow[]; at: number } | null = null;

const idOf = (e: Pick<SiteEdit, "page" | "kind" | "original">) =>
  createHash("sha256").update(JSON.stringify([e.page, e.kind, e.original])).digest("hex");

export async function listEdits(maxAgeMs = 0): Promise<SiteEditRow[]> {
  if (!hasSupabaseKeys()) return Array.from(memory.values());
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.rows;
  const { data, error } = await dbAsServer().from("site_content").select("*").order("updated_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  const rows = data.map((r): SiteEditRow => ({
    page: r.page, kind: r.kind, original: r.original, value: r.value, updatedBy: r.updated_by ?? "", updatedAt: r.updated_at,
  }));
  cache = { rows, at: Date.now() };
  return rows;
}

/** For visitors. An error shows the last known edits, or the original site. */
export async function publicEdits(): Promise<SiteEdit[]> {
  try {
    return (await listEdits(15_000)).map(({ page, kind, original, value }) => ({ page, kind, original, value }));
  } catch (err) {
    console.warn("[content] edits not loaded:", err instanceof Error ? err.message : err);
    const rows = cache?.rows ?? [];
    cache = { rows, at: Date.now() }; // don't retry on every page view
    return rows.map(({ page, kind, original, value }) => ({ page, kind, original, value }));
  }
}

export async function saveEdit(edit: SiteEdit, by: string): Promise<void> {
  const row = { ...edit, updatedBy: by, updatedAt: new Date().toISOString() };
  if (!hasSupabaseKeys()) return void memory.set(idOf(edit), row);
  const { error } = await dbAsServer().from("site_content").upsert({
    id: idOf(edit), page: edit.page, kind: edit.kind, original: edit.original, value: edit.value, updated_by: by, updated_at: row.updatedAt,
  });
  if (error) throw new Error(error.message);
  cache = null;
}

export async function removeEdit(edit: Pick<SiteEdit, "page" | "kind" | "original">): Promise<void> {
  if (!hasSupabaseKeys()) return void memory.delete(idOf(edit));
  const { error } = await dbAsServer().from("site_content").delete().eq("id", idOf(edit));
  if (error) throw new Error(error.message);
  cache = null;
}

/** Checks the file really is a picture, whatever it claims to be. */
function imageType(data: Buffer): { type: string; ext: string } | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: "image/png", ext: "png" };
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

/** Stores a picture and returns its public address, or null if it isn't one. */
export async function saveImage(data: Buffer): Promise<string | null> {
  const kind = imageType(data);
  if (!kind) return null;
  const name = `${randomUUID()}.${kind.ext}`;
  if (!hasSupabaseKeys()) {
    memoryImages.set(name, { type: kind.type, data });
    return `/api/site-image/${name}`;
  }
  const bucket = dbAsServer().storage.from(BUCKET);
  const { error } = await bucket.upload(name, data, { contentType: kind.type, cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  return bucket.getPublicUrl(name).data.publicUrl;
}
export const memoryImage = (name: string) => memoryImages.get(name);

/** Only pictures uploaded through saveImage() can be put on the site. */
export function isOurImage(url: string): boolean {
  const prefix = hasSupabaseKeys() ? dbAsServer().storage.from(BUCKET).getPublicUrl("").data.publicUrl : "/api/site-image/";
  return url.startsWith(prefix) && /^\/?[0-9a-f-]{36}\.(jpg|png|webp)$/.test(url.slice(prefix.length));
}

/** Shrinks a photo to a sensible size for the web, which also drops its location data. */
async function shrink(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error("Your browser can't open that picture. Try a JPG or PNG.");
  const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const type = file.type === "image/png" ? "image/png" : "image/jpeg"; // PNG keeps see-through areas
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.86));
  if (!blob) throw new Error("That picture couldn't be prepared. Try another one.");
  return blob;
}

/** Uploads a picture for the site and returns its address. Admins only. */
export async function uploadPicture(file: File): Promise<string> {
  const failed = "That picture couldn't be uploaded. Please try again.";
  const body = await shrink(file);
  const res = await fetch("/api/admin/images", { method: "POST", headers: { "Content-Type": body.type }, body }).catch(() => null);
  const data = await res?.json().catch(() => ({}));
  if (!res?.ok) throw new Error(data?.message || failed);
  return data.url;
}

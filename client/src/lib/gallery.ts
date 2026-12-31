import { settings, type GallerySetting } from "@shared/site-settings";
import photo1 from "@gallery/photo1.JPG";
import photo2 from "@gallery/photo2.PNG";
import photo3 from "@gallery/photo3.PNG";
import photo4 from "@gallery/photo4.JPG";
import photo5 from "@gallery/photo5.JPG";
import photo6 from "@gallery/photo6.JPG";

const PHOTOS: Record<string, string> = { photo1, photo2, photo3, photo4, photo5, photo6 };

/** The gallery as it came, for the admin page to start from. */
export const DEFAULT_GALLERY: GallerySetting = {
  photos: [
    { key: "photo1", alt: "Lexington workshop performance" },
    { key: "photo2", alt: "Lexington students singing" },
    { key: "photo3", alt: "Lexington camp activity" },
    { key: "photo4", alt: "Lexington group rehearsal" },
    { key: "photo5", alt: "Lexington showcase moment" },
    { key: "photo6", alt: "Lexington camp highlights" },
  ],
  videos: [
    { title: "Performance Video 1 (coming soon)", description: "A full performance from our Lexington showcase.", url: "" },
    { title: "Performance Video 2 (coming soon)", description: "Another showcase performance from Lexington.", url: "" },
  ],
};

export const getGallery = () => settings.gallery ?? DEFAULT_GALLERY;
/** An uploaded picture, or one that came with the website. */
export const galleryPhoto = (p: { key?: string; photo?: string }) => p.photo || (p.key ? PHOTOS[p.key] : undefined);

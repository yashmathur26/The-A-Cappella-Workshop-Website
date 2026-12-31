import { Play, Camera } from 'lucide-react';
import { PageBanner } from '@/components/PageBanner';
import { delay, useReveal } from '@/hooks/use-reveal';
import { useLocation } from '@/contexts/LocationContext';
import { galleryPhoto, getGallery } from '@/lib/gallery';

function toYouTubeEmbedUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname === "youtu.be") {
      const id = u.pathname.replace("/", "");
      return id ? `https://www.youtube.com/embed/${id}` : "";
    }

    if (u.hostname.endsWith("youtube.com")) {
      const id = u.searchParams.get("v") ?? u.pathname.match(/^\/shorts\/([\w-]+)/)?.[1];
      return id ? `https://www.youtube.com/embed/${id}` : "";
    }

    return "";
  } catch {
    return "";
  }
}

// Wide photos lead each row; the rest share the remaining columns.
const PHOTO_SPANS = [
  'lg:col-span-4',
  'lg:col-span-2',
  'lg:col-span-2',
  'lg:col-span-4',
  'lg:col-span-3',
  'lg:col-span-3',
];

function GalleryPhoto({ src, alt }: { src?: string; alt: string }) {
  return (
    <div className="photo h-64 sm:h-72 lg:h-[420px]">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onError={(e) => {
          // Reveal the camera placeholder behind a photo that fails to load
          e.currentTarget.style.display = "none";
          e.currentTarget.nextElementSibling?.classList.remove("hidden");
        }}
      />
      <div className="absolute inset-0 hidden">
        <Camera className="absolute inset-0 m-auto text-ink/50" size={32} />
      </div>
    </div>
  );
}

export default function Gallery() {
  const { currentLocation } = useLocation();
  const isLex = currentLocation === 'lexington';

  const { photos, videos } = getGallery();

  useReveal([currentLocation, photos, videos]);

  return (
    <div>
      <PageBanner eyebrow="Photos & Video" title={<>Gallery &amp; Videos</>}>
        <p>
          Experience the magic of The A Cappella Workshop through our collection of videos, performances, and memorable moments.
        </p>
      </PageBanner>

      <section className="wrap py-16 lg:py-20">
        {isLex ? (
          <>
            <h2 data-reveal="" className="display text-3xl text-brand lg:text-[2.6rem]">Performance Videos</h2>
            <div className="mt-8 grid gap-10 md:grid-cols-2">
              {videos.map((video, i) => (
                <div key={`${i}-${video.title}`} data-reveal="" style={delay(i)}>
                  {video.url && toYouTubeEmbedUrl(video.url) ? (
                    <iframe
                      src={toYouTubeEmbedUrl(video.url)}
                      title={video.title}
                      className="aspect-video w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : (
                    <div className={`flex aspect-video flex-col items-center justify-center gap-4 px-6 text-center text-white ${i % 2 ? 'bg-brand-third' : 'bg-brand'}`}>
                      <Play size={44} fill="currentColor" strokeWidth={0} />
                      <p className="font-bold">{video.title}</p>
                    </div>
                  )}
                  <h3 className="mt-5 text-xl font-black text-brand">{video.title}</h3>
                  <p className="mt-1">{video.description}</p>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div data-reveal="">
            <p className="text-2xl font-black text-brand">Videos coming soon</p>
            <p className="mt-2">We’re collecting performances and highlights for this location.</p>
          </div>
        )}
      </section>

      <section>
        <h2 data-reveal="" className="wrap display pb-8 text-3xl text-brand lg:text-[2.6rem]">
          {isLex ? 'Lexington Photos' : 'Photo Gallery'}
        </h2>

        {isLex ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-6">
            {photos.map((photo, i) => (
              <div key={`${i}-${photo.key ?? photo.photo}`} data-reveal="photo" style={delay(i % 2)} className={PHOTO_SPANS[i % PHOTO_SPANS.length]}>
                <GalleryPhoto src={galleryPhoto(photo)} alt={photo.alt} />
              </div>
            ))}
          </div>
        ) : (
          <div className="wrap grid gap-8 pb-20 md:grid-cols-2">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} data-reveal="" style={delay(i % 2)}>
                <div className="flex aspect-video items-center justify-center bg-mist-deep">
                  <Camera className="text-ink/50" size={32} />
                </div>
                <p className="mt-3">Photo {i + 1}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

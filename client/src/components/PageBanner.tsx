import type { ReactNode } from "react";

interface PageBannerProps {
  eyebrow?: string;
  title: ReactNode;
  /** With a photo, the title sits on it as a solid label. Without, a flat band. */
  image?: string;
  imageClassName?: string;
  /** Intro copy, shown on the flat band only. */
  children?: ReactNode;
}

export function PageBanner({ eyebrow, title, image, imageClassName = "", children }: PageBannerProps) {
  if (image) {
    return (
      <header>
        <div className="relative h-[300px] overflow-hidden bg-brand-deep sm:h-[380px] lg:h-[440px]">
          <img src={image} alt="" className={`hero-settle h-full w-full object-cover ${imageClassName}`} />
          <div className="absolute inset-x-0 bottom-0">
            <div className="wrap pb-6">
              {eyebrow && (
                <p className="rise -ml-3 inline-block bg-white px-3 py-1 text-base font-bold text-brand lg:text-lg">{eyebrow}</p>
              )}
              <h1 className="display title-wipe -ml-[0.22em] text-[2rem] sm:text-5xl lg:text-[3.5rem]">
                <span className="title-label">{title}</span>
              </h1>
            </div>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="bg-brand-second text-white">
      <div className="wrap py-14 lg:py-20">
        {eyebrow && <p className="rise text-lg font-bold">{eyebrow}</p>}
        <h1 className="display rise mt-2 text-4xl sm:text-5xl lg:text-[3.5rem]" style={{ ["--d" as string]: 1 }}>
          {title}
        </h1>
        {children && (
          <div className="rise mt-5 max-w-2xl text-lg lg:text-xl" style={{ ["--d" as string]: 2 }}>
            {children}
          </div>
        )}
      </div>
    </header>
  );
}

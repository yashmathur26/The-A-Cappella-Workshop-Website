import { useEffect, type CSSProperties } from "react";

/**
 * Plays the entrance motion for every [data-reveal] element once, as it scrolls
 * into view. Pass deps when the page swaps in new elements (e.g. location).
 */
export function useReveal(deps: unknown[] = []) {
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute("data-in", "");
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -40px 0px" },
    );
    document
      .querySelectorAll("[data-reveal]:not([data-in])")
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Inline style for staggering siblings. */
export const delay = (i: number) => ({ ["--d" as string]: i }) as CSSProperties;

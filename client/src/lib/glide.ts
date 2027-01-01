let stop: (() => void) | null = null;
/** Starts and stops gently, with an even middle. */
const ease = (t: number) => 0.5 - Math.cos(Math.PI * t) / 2;

/**
 * A quick, soft scroll to part of the page. The visitor's own scrolling, tap or
 * key press ends it. Jumps for anyone who asked their device for less motion.
 */
export function glideTo(el: Element | null, block: "start" | "center" = "start"): void {
  stop?.();
  if (!el) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return el.scrollIntoView({ block, behavior: "instant" });
  // Worked out again on every frame, because the page can grow on the way there.
  const target = () => {
    const box = el.getBoundingClientRect();
    const gap = block === "center" ? Math.max(0, (window.innerHeight - box.height) / 2) : parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    return Math.min(Math.max(0, window.scrollY + box.top - gap), document.documentElement.scrollHeight - window.innerHeight);
  };
  const from = window.scrollY;
  const length = Math.min(1100, 450 + Math.abs(target() - from) * 0.35);
  const began = performance.now();
  let frame = 0;
  const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const end = () => {
    cancelAnimationFrame(frame);
    events.forEach((e) => window.removeEventListener(e, end));
    stop = null;
  };
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - began) / length));
    window.scrollTo({ top: from + (target() - from) * ease(t), behavior: "instant" });
    if (t < 1) frame = requestAnimationFrame(step);
    else end();
  };
  events.forEach((e) => window.addEventListener(e, end, { passive: true }));
  stop = end;
  frame = requestAnimationFrame(step);
}

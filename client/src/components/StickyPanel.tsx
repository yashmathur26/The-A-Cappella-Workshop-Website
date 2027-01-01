import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Panel } from "@/components/ui/panel";

const UNDER_NAV = 112;

/**
 * Follows along beside the page without ever being cut off. One taller than the
 * window keeps its lower end in view, `room` above the bottom, as you scroll down.
 */
export function StickyPanel({ room, className = "", children }: { room: number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(UNDER_NAV);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => setTop(Math.min(UNDER_NAV, window.innerHeight - room - el.offsetHeight));
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [room]);
  return (
    <div ref={ref} className="sticky transition-[top] duration-300" style={{ top }}>
      <Panel className={className}>{children}</Panel>
    </div>
  );
}

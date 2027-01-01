import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2 } from "lucide-react";

export const nextButton = "btn btn-white min-h-14 flex-1 !px-4 !py-3 !text-lg focus-visible:outline-white lg:!text-xl";

/** The one next thing to do, in a bar along the bottom of the screen. `children` are its buttons. */
export function NextBar({ show, status, children }: { show: boolean; status: ReactNode; children: ReactNode }) {
  return createPortal(
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
          className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-white bg-brand text-white shadow-[0_-8px_30px_rgb(0_0_0/0.25)]"
        >
          <div className="wrap flex flex-col gap-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3 lg:flex-row lg:items-center lg:justify-between lg:gap-8 lg:py-4">
            <p className="flex items-center justify-center gap-2.5 font-bold lg:text-xl" role="status">
              <CheckCircle2 className="h-5 w-5 shrink-0 lg:h-7 lg:w-7" aria-hidden />
              <span>{status}</span>
            </p>
            <div className="flex gap-3 lg:w-[30rem] lg:shrink-0">{children}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Whether something has reached the upper half of the screen. */
export function useReached(ref: RefObject<Element>) {
  const [reached, setReached] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setReached(entry.isIntersecting), { rootMargin: "0px 0px -45% 0px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return reached;
}

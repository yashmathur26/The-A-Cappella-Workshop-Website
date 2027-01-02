import { useEffect, useRef } from "react";

/** Runs when the back button brings a page back just as it was left, like with a pay button still saying "One moment…". */
export function useCameBack(reset: () => void) {
  const latest = useRef(reset);
  latest.current = reset;
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) latest.current(); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
}

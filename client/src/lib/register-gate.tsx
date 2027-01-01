import { useEffect, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Redirect } from "wouter";
import { useBrowserLocation, navigate as go } from "wouter/use-browser-location";
import type { AuthSession } from "@shared/parent-forms";
import { isRegisterPage } from "@/lib/checkout-resume";
import { queryClient } from "@/lib/queryClient";
import { useSession } from "@/lib/session";
import { WEEKS_ANNOUNCED } from "@/lib/season";
import loginPhoto from "@gallery/home/m4.jpg";

/** Registering starts with signing in. While weeks are unannounced the page is only information, so it stays open. */
const mustSignIn = (session?: AuthSession) => Boolean(session?.configured && !session.user && (WEEKS_ANNOUNCED || session.preview));
const signInFor = (page: string) => `/login?next=${encodeURIComponent(page)}`;

type NavigateOptions = Parameters<typeof go>[1];

/** Register links go straight to sign-in for signed-out visitors, as one soft fade. */
const navigate = (to: string | URL, options?: NavigateOptions) => {
  const page = String(to);
  if (!isRegisterPage(page) || !mustSignIn(queryClient.getQueryData<AuthSession>(["/api/auth/session"]))) return go(to, options);
  const move = () => go(signInFor(page), options);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = (document as { startViewTransition?: (change: () => void) => unknown }).startViewTransition;
  if (!start || still) return move();
  start.call(document, () => flushSync(move));
};

export const useSiteLocation = (...args: Parameters<typeof useBrowserLocation>): ReturnType<typeof useBrowserLocation> =>
  [useBrowserLocation(...args)[0], navigate];

/** Around the register page, for visitors who open its address directly. */
export function RegisterGate({ children }: { children: ReactNode }) {
  const { data: session, isLoading } = useSession();
  if (isLoading && WEEKS_ANNOUNCED) return <div className="min-h-screen" />;
  if (mustSignIn(session)) return <Redirect to={signInFor(window.location.pathname + window.location.search + window.location.hash)} replace />;
  return <>{children}</>;
}

/** Has the sign-in photo ready, so it doesn't pop in late. */
export function usePreloadedSignIn() {
  const { data: session } = useSession();
  const needed = mustSignIn(session);
  useEffect(() => {
    if (!needed || !window.matchMedia("(min-width: 1024px)").matches) return;
    const timer = setTimeout(() => { new Image().src = loginPhoto; }, 800);
    return () => clearTimeout(timer);
  }, [needed]);
}

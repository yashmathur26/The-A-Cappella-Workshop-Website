import { Redirect, Router as LocationRouter, Switch, Route, useLocation, useSearch } from "wouter";
import { isShown } from "@shared/site-settings";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Navigation } from "@/components/ui/navigation";
import { Footer } from "@/components/Footer";
import { LocationProvider, useLocation as useLocationContext } from "@/contexts/LocationContext";
import { useVisitTracker } from "@/hooks/use-visit-tracker";
import Home from "@/pages/home";
import About from "@/pages/about";
import FAQ from "@/pages/faq";
import Gallery from "@/pages/gallery";
import CampRegistration from "@/pages/camp-registration";
import Staff from "@/pages/staff";
import PayBalance from "@/pages/pay-balance";
import FindSignup from "@/pages/find-signup";
import PayZelle from "@/pages/pay-zelle";
import { ZelleThanks } from "@/components/ZelleThanks";
import Privacy from "@/pages/privacy";
import Terms from "@/pages/terms";
import Status from "@/pages/status";
import Login from "@/pages/login";
import Dashboard from "@/pages/dashboard";
import NotFound from "@/pages/not-found";
import { useEditing } from "@/lib/edit-mode";
import { useSession } from "@/lib/session";
import { RegisterGate, usePreloadedSignIn, useSiteLocation } from "@/lib/register-gate";
import { refresh as refreshEdits } from "@/lib/site-content";

// Only admins ever load these.
const Admin = lazy(() => import("@/pages/admin"));
const SiteEditor = lazy(() => import("@/components/SiteEditor"));

function LocationAwareHome({ location: routeLocation }: { location: 'lexington' | 'newton-wellesley' | 'wayland' }) {
  const { setLocation } = useLocationContext();
  
  useEffect(() => {
    setLocation(routeLocation);
  }, [routeLocation, setLocation]);
  
  return <Home />;
}

function LocationAwareRegistration({ location: routeLocation }: { location: 'lexington' | 'newton-wellesley' | 'wayland' }) {
  const { setLocation, currentLocation } = useLocationContext();
  const [location] = useLocation();
  const hasSynced = useRef(false);
  
  useEffect(() => {
    // Always set the location based on the route, regardless of current location
    setLocation(routeLocation);
  }, [routeLocation, setLocation]);
  
  // If user switches location while on registration page, redirect to home for that location
  useEffect(() => {
    if (currentLocation === routeLocation) {
      hasSynced.current = true;
      return;
    }
    // On a direct visit the context still holds its default until the effect
    // above applies, which isn't the user switching location.
    if (!hasSynced.current) return;

    if (location.includes('/register') || location.includes('/camp-registration')) {
      // User changed location while on registration page - redirect to home
      if (currentLocation === 'lexington') {
        window.location.href = '/';
      } else if (currentLocation === 'newton-wellesley') {
        window.location.href = '/newton';
      } else if (currentLocation === 'wayland') {
        window.location.href = '/wayland';
      }
    }
  }, [currentLocation, routeLocation, location]);
  
  return <RegisterGate><CampRegistration /></RegisterGate>;
}

/** Starts over when the address changes, such as pressing Register while on the sign-in page. */
function FreshLogin() {
  return <Login key={useSearch()} />;
}

function Router() {
  const [location] = useLocation();
  const editing = useEditing();
  const { data: session } = useSession();
  
  // Track visits automatically
  useVisitTracker();
  
  // Start each page at the top (registration handles its own #week links)
  useLayoutEffect(() => {
    if (!window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location]);
  useEffect(() => { refreshEdits(); }, [location]);
  usePreloadedSignIn();
  // Going back after paying can show a saved copy of a page, with the old cart on it.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) window.dispatchEvent(new Event('cartUpdated')); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  // Show footer on all pages except registration, pay-balance and login
  const showFooter = !location.startsWith('/camp-registration') && 
                     !location.startsWith('/register') &&
                     !location.startsWith('/pay-balance') &&
                     !location.startsWith('/login');
  
  return (
    <>
      <Navigation />
      <Switch>
        {/* Locations camp isn't running go to the home page. */}
        {!isShown("newton-wellesley") && <Route path={/^\/newton(\/.*)?$/}><Redirect to="/" replace /></Route>}
        {!isShown("wayland") && <Route path={/^\/wayland(\/.*)?$/}><Redirect to="/" replace /></Route>}
        <Route path="/newton/camp-registration">
          <LocationAwareRegistration location="newton-wellesley" />
        </Route>
        <Route path="/newton/register">
          <LocationAwareRegistration location="newton-wellesley" />
        </Route>
        <Route path="/wayland/camp-registration">
          <LocationAwareRegistration location="wayland" />
        </Route>
        <Route path="/wayland/register">
          <LocationAwareRegistration location="wayland" />
        </Route>
        <Route path="/newton">
          <LocationAwareHome location="newton-wellesley" />
        </Route>
        <Route path="/wayland">
          <LocationAwareHome location="wayland" />
        </Route>
        <Route path="/">
          <LocationAwareHome location="lexington" />
        </Route>
        <Route path="/about" component={About} />
        <Route path="/faq" component={FAQ} />
        <Route path="/gallery" component={Gallery} />
        <Route path="/staff" component={Staff} />
        <Route path="/teachers" component={Staff} />
        <Route path="/camp-registration"><RegisterGate><CampRegistration /></RegisterGate></Route>
        <Route path="/register"><RegisterGate><CampRegistration /></RegisterGate></Route>
        <Route path="/pay-balance" component={PayBalance} />
        <Route path="/pay-zelle" component={PayZelle} />
        <Route path="/find-signup" component={FindSignup} />
        {/* Linked from before codes were enough to finish an account. */}
        <Route path="/finish-account"><Redirect to="/dashboard" replace /></Route>
        <Route path="/privacy" component={Privacy} />
        <Route path="/terms" component={Terms} />
        <Route path="/success">{() => { const zelle = new URLSearchParams(window.location.search).get("zelle"); return zelle ? <ZelleThanks key={zelle} id={zelle} /> : <Status />; }}</Route>
        <Route path="/login" component={FreshLogin} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/admin"><Suspense fallback={<div className="min-h-[70vh]" />}><Admin /></Suspense></Route>
        <Route component={NotFound} />
      </Switch>
      {showFooter && <Footer />}
      {editing && session?.user?.isAdmin && location !== '/admin' && <Suspense fallback={null}><SiteEditor /></Suspense>}
    </>
  );
}

function App() {
  // Weeks, prices and lists changed: draw everything again.
  const [, redraw] = useState(0);
  useEffect(() => {
    const onChange = () => redraw((n) => n + 1);
    window.addEventListener("settingsChanged", onChange);
    return () => window.removeEventListener("settingsChanged", onChange);
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <LocationProvider>
        <TooltipProvider>
          <Toaster />
          <LocationRouter hook={useSiteLocation}><Router /></LocationRouter>
        </TooltipProvider>
      </LocationProvider>
    </QueryClientProvider>
  );
}

export default App;

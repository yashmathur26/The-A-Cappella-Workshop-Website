import { useCameBack } from '@/hooks/use-came-back';
import { properName } from "@shared/names";
import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, type Variants } from 'framer-motion';
import { Panel } from '@/components/ui/panel';
import { PageBanner } from '@/components/PageBanner';
import bannerImg from '@gallery/home/register.jpg';
import { InteractiveCard } from '@/components/ui/interactive-card';
import { NextBar, nextButton } from '@/components/NextBar';
import { AddToCartButton } from '@/components/ui/add-to-cart-button';
import { AnimatedCheck } from '@/components/ui/animated-check';
import { BrandButton } from '@/components/ui/brand-button';
import { CartManager, type AppliedCode, type CartItem } from '@/lib/cart';
import { getWeekStatus } from '@/lib/camp-weeks';
import { StickyPanel } from '@/components/StickyPanel';
import { bookedWeeks, ChildChooser, readChildCount, sameName, saveChildCount, type ChildCount, type PickedChild } from '@/components/ChildPicker';
import { api } from '@/lib/session';
import type { DashboardData } from '@shared/parent-forms';
import { SEASON, WEEKS_ANNOUNCED, WEEKS_COMING_SOON, FREE_CHECKOUT_NOTE, isFreeWeek } from '@/lib/season';
import { apiRequest } from '@/lib/queryClient';
import { glideTo } from '@/lib/glide';
import { LastForm } from '@/components/LastForm';
import { forgetBookedForms, forgetForm, noteFormPaying, savedForms, saveForm, sameWeeks, type SavedForm } from '@/lib/saved-forms';
import { goToLoginBeforePaying, takeResumeDetails } from '@/lib/checkout-resume';
import { ApiError, useSession } from '@/lib/session';
import { useZelleOn } from '@/lib/zelle';
import { PayChoice, type PayWith } from '@/components/PayChoice';
import { RegistrationForm, resendWithName } from '@/components/RegistrationForm';
import { useToast } from '@/hooks/use-toast';
import { useLocation as useWouterLocation } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ArrowDown, Tag, X, AlertTriangle, MapPin, ShoppingCart, CheckCircle2, Loader2 } from "lucide-react";
import { useLocation } from '@/contexts/LocationContext';
import { DEPOSIT_DOLLARS, describeRule, priceCart } from '@shared/promo';
import { getCampWeekLabel } from '@shared/camp-week-labels';
import { PromoReferralCodeField } from '@/components/PromoReferralCodeField';


// Set to true to show maintenance message, false to show normal registration
const MAINTENANCE_MODE = false;

// --- Shared motion presets (purely presentational) ---
const springy = { type: 'spring' as const, stiffness: 320, damping: 30 };

const staggerList: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const riseItem: Variants = {
  hidden: { opacity: 0, y: 22 },
  show: { opacity: 1, y: 0, transition: springy },
};

const cartRow: Variants = {
  hidden: { opacity: 0, x: 16, height: 0 },
  show: { opacity: 1, x: 0, height: 'auto', transition: springy },
  exit: { opacity: 0, x: -16, height: 0, transition: { duration: 0.2 } },
};

// Backdrop + panel transitions for the modals/drawers.
const backdrop: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.2 } },
};

const modalPanel: Variants = {
  hidden: { opacity: 0, y: 40, scale: 0.96 },
  show: { opacity: 1, y: 0, scale: 1, transition: { ...springy, damping: 28 } },
  exit: { opacity: 0, y: 30, scale: 0.97, transition: { duration: 0.18 } },
};

const drawerPanel: Variants = {
  hidden: { y: '100%' },
  show: { y: 0, transition: { ...springy, damping: 32 } },
  exit: { y: '100%', transition: { duration: 0.25 } },
};

const goTo = (id: string, wait = 0) => void window.setTimeout(() => glideTo(document.getElementById(id)), wait);

/** Noted on this entry in the browser's history: whose payment they left for, if they come back to it. */
const wentToPay = (): string => window.history.state?.wentToPay ?? '';
const noteWentToPay = (child: string) => window.history.replaceState({ ...window.history.state, wentToPay: child }, '');

/** apiRequest errors read `403: {"message":"..."}`; show only the message. */
function serverMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  try {
    return JSON.parse(text.slice(text.indexOf('{'))).message || 'Checkout could not be opened. Please try again.';
  } catch {
    return 'Checkout could not be opened. Please try again.';
  }
}

export default function Register() {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  useCameBack(() => {
    setIsLoading(false);
    setCheckoutTransition(false);
    setPaymentStatus('none');
  });
  const [showForm, setShowForm] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [registrationIds, setRegistrationIds] = useState<string[]>([]);
  const [promoCode, setPromoCode] = useState(CartManager.getAppliedCodeDisplay());
  const [promoError, setPromoError] = useState("");
  const [isApplyingCode, setIsApplyingCode] = useState(false);
  const [parentEmail, setParentEmail] = useState("");
  const [childName, setChildName] = useState("");
  const [parentName, setParentName] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<'none' | 'pending' | 'completed' | 'incomplete'>('none');
  const [formSubmitted, setFormSubmitted] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [bypassMaintenance, setBypassMaintenance] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [autoFillFailed, setAutoFillFailed] = useState(false);
  const [isLoadingContact, setIsLoadingContact] = useState(false);
  // A code that only works on full payments, entered with deposits in the cart.
  const [pendingDiscountCode, setPendingDiscountCode] = useState<{ code: AppliedCode; saves: number } | null>(null);
  const [switchedToFull, setSwitchedToFull] = useState(false);
  const [checkoutTransition, setCheckoutTransition] = useState(false);
  // Our own form normally; the embedded Google Form if ours can't be used.
  const [useGoogleForm, setUseGoogleForm] = useState(false);
  const showGoogleForm = useCallback(() => setUseGoogleForm(true), []);
  const [isResuming, setIsResuming] = useState(false);
  const { data: session } = useSession();
  const zelle = useZelleOn();
  // Nothing is chosen for them. Kept only while they sign in or look at the payment page, so it's still chosen when they're back.
  const [payWith, setPayWith] = useState<PayWith | null>(() => {
    const before = wentToPay() || new URLSearchParams(window.location.search).get('resume') === '1' ? sessionStorage.getItem('pay-with') : null;
    return before === 'zelle' || before === 'card' ? before : null;
  });
  const [askPayWith, setAskPayWith] = useState(false);
  const choosePayWith = (how: PayWith) => { sessionStorage.setItem('pay-with', how); setPayWith(how); setAskPayWith(false); };
  // Not when a code takes everything off: there's nothing to send.
  const somethingToPay = CartManager.getCartSubtotal() > 0 && (CartManager.isFreeTest() || CartManager.getCartTotal() > 0);
  const byZelle = payWith === 'zelle' && zelle !== false && somethingToPay;
  const mustChoose = Boolean(zelle) && somethingToPay && !payWith;
  // Children this parent has signed up before. The page works the same without them.
  const { data: family, isLoading: familyLoading } = useQuery<DashboardData>({
    queryKey: ['/api/parent/dashboard'], queryFn: () => api('GET', '/api/parent/dashboard'), enabled: Boolean(session?.user) && WEEKS_ANNOUNCED, retry: false,
  });
  const campers = family?.campers ?? [];
  // From "Register another child" and "Add a week" on the dashboard.
  const [child, setChild] = useState<PickedChild>(() => new URLSearchParams(window.location.search).get('child'));
  const pickedCamper = campers.find((c) => c.id === child);
  const [childCount, setChildCount] = useState(readChildCount);
  const changeChildCount = (count: ChildCount) => { saveChildCount(count); setChildCount(count); };
  const booked = new Map(bookedWeeks(pickedCamper).map((w) => [w.weekId, w]));
  
  const [sessionId] = useState(() => {
    // Generate or retrieve session ID
    const stored = localStorage.getItem('registration-session-id');
    if (stored) return stored;
    const newId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    localStorage.setItem('registration-session-id', newId);
    return newId;
  });
  const paymentWindowRef = useRef<Window | null>(null);
  const statusCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const formCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const initialLoadRef = useRef(false);
  const formReadyRef = useRef(false);
  const { toast } = useToast();
  const [, setWouterLocation] = useWouterLocation();
  const { currentLocation, locationData } = useLocation();
  const parentEmailRef = useRef(parentEmail);
  const currentLocationRef = useRef(currentLocation);

  // Get location-specific weeks and pricing
  const WEEKS = locationData[currentLocation].weeks;

  // Weeks still open for signup float to the top; finished ones sink to the
  // bottom. `number` keeps each week's original position ("Week 3" stays
  // Week 3 even when it's listed first) — sort() is stable, so weeks within
  // each group stay in calendar order.
  const ORDERED_WEEKS = WEEKS
    .map((week, index) => ({ week, number: index + 1 }))
    .sort((a, b) =>
      Number(getWeekStatus(a.week.id) !== 'upcoming') -
      Number(getWeekStatus(b.week.id) !== 'upcoming'),
    );

  // Deep-link: /camp-registration#week-<id> (from the home "Weeks Running"
  // list) scrolls to and briefly highlights that week's card.
  useEffect(() => {
    const m = window.location.hash.match(/^#week-(.+)$/);
    if (!m) return;
    const id = `week-${m[1]}`;
    const t = setTimeout(() => {
      const el = document.getElementById(id);
      if (!el) return;
      glideTo(el, 'center');
      el.classList.add('week-flash');
      setTimeout(() => el.classList.remove('week-flash'), 1400);
    }, 350);
    return () => clearTimeout(t);
  }, []);

  // Whether the form is on screen yet; until it is, a big button leads there.
  const [formInView, setFormInView] = useState(false);
  const [submitBar, setSubmitBar] = useState(false);
  useEffect(() => {
    const form = document.getElementById('registration-form');
    if (!form) return setFormInView(false);
    const observer = new IntersectionObserver(([entry]) => setFormInView(entry.isIntersecting), { rootMargin: '0px 0px -45% 0px' });
    observer.observe(form);
    return () => observer.disconnect();
  }, [showForm]);

  useEffect(() => {
    setCart(CartManager.getCart());
    setPromoCode(CartManager.getAppliedCodeDisplay());
    
    const handleStorageChange = () => {
      setCart(CartManager.getCart());
      setPromoCode(CartManager.getAppliedCodeDisplay());
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('cartUpdated', handleStorageChange);
    
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('cartUpdated', handleStorageChange);
      
      // Cleanup payment monitoring
      if (statusCheckIntervalRef.current) {
        clearInterval(statusCheckIntervalRef.current);
      }
      // Cleanup form status checking
      if (formCheckIntervalRef.current) {
        clearInterval(formCheckIntervalRef.current);
      }
    };
  }, []);

  useEffect(() => {
    parentEmailRef.current = parentEmail;
    currentLocationRef.current = currentLocation;
  });

  // Register email with server when user types it (so we can match form submission by email — no "Registration ID" field in form needed)
  useEffect(() => {
    if (!showForm || !useGoogleForm || !parentEmail.trim()) return;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(parentEmail.trim())) return;
    const t = setTimeout(() => {
      fetch('/api/register-form-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, email: parentEmail.trim() }),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
  }, [showForm, useGoogleForm, parentEmail, sessionId]);

  // Poll for form submission status (and contact info from Google Sheet or webhook)
  // Keep polling even after formSubmitted=true until we get contact data
  useEffect(() => {
    const hasContactData = parentEmail.trim() && childName.trim();
    
    // Poll if: form is shown AND (form not submitted yet OR submitted but no contact data yet)
    if (showForm && useGoogleForm && (!formSubmitted || !hasContactData)) {
      const checkFormStatus = async () => {
        try {
          const response = await fetch(`/api/check-form-status/${sessionId}`);
          const data = await response.json();
          if (data.submitted) {
            // Only set formSubmitted if not already set
            if (!formSubmitted) {
              setFormSubmitted(true);
            }
            // Auto-fill contact info if received from webhook
            if (data.parentEmail && data.childName) {
              setParentEmail(data.parentEmail);
              if (data.childName) setChildName(data.childName);
              if (data.parentName) setParentName(data.parentName);
              // Webhook arrived — close the loading state in the contact modal.
              setIsLoadingContact(false);
              setAutoFillFailed(false);
              toast({
                title: "Contact Info Received!",
                description: "Your info from the form has been filled in. You can proceed to checkout.",
              });
              // Stop polling - we have what we need
              if (formCheckIntervalRef.current) {
                clearInterval(formCheckIntervalRef.current);
              }
            }
          }
        } catch (error) {
          console.error('Error checking form status:', error);
        }
      };

      checkFormStatus();
      formCheckIntervalRef.current = setInterval(checkFormStatus, 2000); // Poll every 2s for faster response
    }

    return () => {
      if (formCheckIntervalRef.current) {
        clearInterval(formCheckIntervalRef.current);
      }
    };
  }, [showForm, useGoogleForm, formSubmitted, sessionId, toast, parentEmail, childName]);

  // A week the chosen child already has can't be paid for twice.
  const bookedIds = Array.from(booked.keys()).join();
  useEffect(() => {
    const twice = CartManager.getCart().filter((item) => bookedIds.split(',').includes(item.weekId));
    twice.forEach((item) => CartManager.removeFromCart(item.weekId));
  }, [bookedIds]);

  const pickChild = (id: string) => {
    if (id === child) return;
    setChild(id);
    setLastForm(null);
    // The form is filled in once for each child.
    setFormSubmitted(false);
    setPayWith(null);
    cameBackFor.current = '';
    setChildName('');
  };

  // Forms they sent before but haven't paid for. Only shown to the account they belong to.
  const [saved, setSaved] = useState(savedForms);
  const [lastForm, setLastForm] = useState<SavedForm | null>(null);
  useEffect(() => {
    if (!family) return;
    forgetBookedForms(family.campers);
    setSaved(savedForms());
  }, [family]);
  const account = session?.user?.email ?? '';
  const readyForms = session && !familyLoading && !formSubmitted
    ? saved.filter((f) => f.at !== lastForm?.at && f.location === currentLocation && (!f.owner || f.owner === account) && CartManager.stillOpen(f.items).length > 0) : [];
  const carryOn = (form: SavedForm) => {
    if (!CartManager.getCartCount()) {
      CartManager.setCart(CartManager.stillOpen(form.items));
      if (form.code) CartManager.setAppliedCode(form.code);
      window.dispatchEvent(new Event('cartUpdated'));
    }
    setChild(campers.find((c) => sameName(c.name, form.contact.childName))?.id ?? 'new');
    setShowForm(true);
    if (sameWeeks(CartManager.getCart().map((i) => i.weekId), form.weeks)) {
      // It's already been sent, so there's only paying left.
      setParentEmail(form.contact.parentEmail);
      setChildName(form.contact.childName);
      setParentName(form.contact.parentName);
      setFormSubmitted(true);
    } else {
      // The form says which weeks, so it has to be sent again.
      setLastForm(form);
    }
    goTo('registration-form', 150);
  };
  // Back from the payment page: everything as they left it, when the browser didn't keep the page itself.
  const cameBackFor = useRef(wentToPay());
  const leftForm = cameBackFor.current ? readyForms.find((f) => sameName(f.contact.childName, cameBackFor.current)) : undefined;
  useEffect(() => {
    if (!leftForm) return;
    cameBackFor.current = '';
    carryOn(leftForm);
    // Only once, when the form is first found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftForm]);
  const lastForms = (className: string) => <LastForm forms={readyForms} onUse={carryOn} onRemove={(f) => { forgetForm(f); setSaved(savedForms()); }} className={className} />;

  const chooser = { count: childCount, onCount: changeChildCount, campers, picked: child, onPick: pickChild, name: properName(childName) || pickedCamper?.name || '' };

  const addWeekToCart = (weekId: string, paymentType: 'full' | 'deposit') => {
    const week = WEEKS.find(w => w.id === weekId);
    if (week) {
      const result = CartManager.addToCart(weekId, paymentType, week, locationData[currentLocation].name);
      
      if (!result.success && result.error === 'week_closed') {
        toast({
          title: "Week no longer available",
          description: `${week.label} has already started. Please choose one of the remaining weeks.`,
          variant: "destructive",
        });
        return;
      }

      if (!result.success && result.error === 'location_mismatch') {
        toast({
          title: "Different Location in Cart",
          description: `Your cart contains items from ${result.currentLocation}. Please complete that purchase first, or clear your cart to add ${locationData[currentLocation].name} weeks.`,
          variant: "destructive",
        });
        return;
      }
      
      setCart(CartManager.getCart());
      window.dispatchEvent(new Event('cartUpdated'));
      setShowForm(true);
    }
  };


  const removeWeekFromCart = (weekId: string) => {
    CartManager.removeFromCart(weekId);
    setCart(CartManager.getCart());
    window.dispatchEvent(new Event('cartUpdated'));
  };

  const clearCart = () => {
    CartManager.clearCart();
    setCart([]);
    window.dispatchEvent(new Event('cartUpdated'));
  };

  const handlePromoCodeSubmit = async () => {
    const typed = promoCode.trim();
    setPromoError("");
    if (!typed) {
      CartManager.clearAppliedCode();
      return;
    }

    setIsApplyingCode(true);
    try {
      const response = await apiRequest('POST', '/api/validate-referral-code', { code: typed });
      const data: { valid: boolean; message?: string; code: AppliedCode; usesLeft: number | null } = await response.json();
      if (!data.valid) {
        CartManager.clearAppliedCode();
        setPromoCode(typed);
        setPromoError(data.message || "Invalid promo/referral code");
        return;
      }

      const { saved, problem } = CartManager.getCartCount() ? priceCart(CartManager.getCart(), data.code) : { saved: 0, problem: null };
      if (problem === 'weeks') {
        CartManager.clearAppliedCode();
        setPromoCode(typed);
        setPromoError(`This code only works for ${data.code.weeks.map((id) => getCampWeekLabel(id)).join(' and ')}.`);
        return;
      }
      if (problem === 'deposit') {
        // Only for full payments: offer to switch before applying it.
        setPendingDiscountCode({ code: data.code, saves: priceCart(CartManager.asFullPayments(), data.code).saved });
        return;
      }

      CartManager.setAppliedCode(data.code);
      const left = data.usesLeft === null ? '' : ` (${data.usesLeft} use${data.usesLeft === 1 ? "" : "s"} remaining)`;
      toast({ title: "Code applied!", description: saved > 0 ? `You saved $${saved}${left}` : `${describeRule(data.code)}${left}` });
    } catch {
      setPromoError("Could not validate code. Please try again.");
    } finally {
      setIsApplyingCode(false);
    }
  };

  const handleRemovePromo = () => {
    CartManager.clearAppliedCode();
    setPromoCode("");
    setPromoError("");
    setCart(CartManager.getCart());
    toast({
      title: "Code removed",
    });
  };

  // Customer confirmed switching their deposit(s) to full payment to use the code.
  const handleConfirmSwitchToFull = () => {
    if (!pendingDiscountCode) return;
    CartManager.convertDepositsToFull();
    CartManager.setAppliedCode(pendingDiscountCode.code);
    setPromoError("");
    setSwitchedToFull(true);
  };

  // Head to payment from the discount popup (form is already done). Used by both
  // the "go to payment" success action and the "pay with deposit" decline action.
  const goToPaymentFromDiscountPopup = () => {
    setPendingDiscountCode(null);
    setSwitchedToFull(false);
    if (parentEmail.trim() && childName.trim()) {
      setShowContactModal(false);
      proceedToPayment();
    } else {
      setShowContactModal(true);
    }
  };

  // Customer declined switching — keep the deposit (no discount) and pay anyway.
  const handleCancelSwitchToFull = () => {
    CartManager.clearAppliedCode();
    setPromoCode("");
    setPromoError("");
    setCart(CartManager.getCart());
    goToPaymentFromDiscountPopup();
  };

  // From the success screen, head straight to payment.
  const handleGoToPaymentAfterSwitch = () => {
    goToPaymentFromDiscountPopup();
  };

  // Close the popup without applying the code or going to payment (X button).
  const handleDismissDiscountPopup = () => {
    setPendingDiscountCode(null);
    setSwitchedToFull(false);
  };

  // Reset iframe detection refs when form section is shown/hidden
  useEffect(() => {
    if (showForm && useGoogleForm) {
      initialLoadRef.current = false;
      formReadyRef.current = false;
    }
  }, [showForm, useGoogleForm]);

  // Detect Google Form submission via iframe load events
  // When the form is submitted, Google redirects the iframe to a confirmation page,
  // which triggers a new 'load' event we can detect.
  const handleIframeLoad = () => {
    if (!initialLoadRef.current) {
      initialLoadRef.current = true;
      // Wait for any redirects (e.g. forms.gle short URLs) to settle
      // before we start tracking submission loads
      setTimeout(() => {
        formReadyRef.current = true;
      }, 3000);
      return;
    }

    if (!formReadyRef.current) {
      // Intermediate load from redirect — ignore
      return;
    }

    // A load event after the form was ready = the user submitted the form
    if (!formSubmitted) {
      setFormSubmitted(true);
      setShowContactModal(true);
      setIsLoadingContact(true);
      setAutoFillFailed(false);

      // Mark session as awaiting contact data (matches Apps Script / Typeform webhooks if configured)
      fetch('/api/google-form-submitted', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      }).catch(() => {});

      // Auto-fill races two paths:
      //   A) The Apps Script webhook (instant, cache-free) — handled by the
      //      `/api/check-form-status/:sessionId` poller in another effect.
      //   B) Google's published CSV — which is cached up to ~5 min by Google,
      //      so a "just submitted" row may not appear immediately.
      //
      // We retry the CSV fetch for ~25 seconds with backoff. If neither path
      // yields data by then, we show the modal in "manual entry" mode so the
      // user can type their info and proceed to checkout.
      type ContactInfo = {
        parentEmail?: string;
        childName?: string | null;
        parentName?: string | null;
      };
      const loadContactFromSheet = async (): Promise<ContactInfo | null> => {
        // Backoff schedule (ms): ~25 sec total of retries.
        const delays = [0, 1500, 2500, 3500, 4500, 5500, 7000];
        for (let attempt = 0; attempt < delays.length; attempt++) {
          if (delays[attempt] > 0) {
            await new Promise((r) => setTimeout(r, delays[attempt]));
          }
          // If a webhook already populated the cart fields (via the polling
          // effect), bail out — no need to keep hammering the CSV endpoint.
          if (parentEmailRef.current.trim()) {
            return { parentEmail: parentEmailRef.current.trim() };
          }
          try {
            const pe = parentEmailRef.current.trim();
            const res = await fetch('/api/fetch-form-from-sheet', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId,
                location: currentLocationRef.current,
                ...(pe ? { parentEmail: pe } : {}),
              }),
            });
            if (!res.ok) continue;
            const data = (await res.json()) as ContactInfo;
            if (data.parentEmail?.trim()) {
              return data;
            }
          } catch {
            /* retry */
          }
        }
        return null;
      };

      void loadContactFromSheet().then((data) => {
        setIsLoadingContact(false);
        // The webhook poller may have already filled fields; only overwrite
        // empty ones to avoid clobbering anything the user typed manually.
        if (data?.parentEmail) {
          setParentEmail((prev) => prev.trim() || data.parentEmail!);
          if (data.childName) setChildName((prev) => prev.trim() || data.childName!);
          if (data.parentName) setParentName((prev) => prev.trim() || data.parentName!);
          setAutoFillFailed(false);
        } else if (!parentEmailRef.current.trim()) {
          setAutoFillFailed(true);
        }
      });
    }
  };

  /** Weeks in the cart that this student already has. */
  const alreadyBooked = (name: string) => {
    const known = campers.find((c) => sameName(c.name, name));
    return { known, already: bookedWeeks(known).filter((w) => cart.some((item) => item.weekId === w.weekId)) };
  };
  const proceedToPayment = async () => {
    if (cart.length === 0) return;
    
    // Check if form has been submitted
    if (!formSubmitted) {
      toast({
        title: "Registration Form Required",
        description: "Please complete the registration form above before proceeding to checkout.",
        variant: "destructive",
      });
      return;
    }
    
    // Require contact info (from form or manual fallback)
    if (!parentEmail.trim() || !childName.trim()) {
      toast({
        title: "Contact info needed",
        description: "Submit the form above so your info appears here, or use the fallback in the cart.",
        variant: "destructive",
      });
      return;
    }
    
    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(parentEmail.trim())) {
      toast({
        title: "Invalid email address",
        description: "Please enter a valid email address (e.g., parent@example.com)",
        variant: "destructive",
      });
      return;
    }

    if (mustChoose) {
      setAskPayWith(true);
      window.setTimeout(() => glideTo(document.getElementById('pay-choice'), 'center'), 50);
      return;
    }

    const { known, already } = alreadyBooked(childName);
    if (already.length) {
      toast({
        title: `${known!.name} is already signed up`,
        description: `${known!.name} already has ${already.map((w) => w.weekLabel).join(' and ')}. Remove it from your cart, or change the student's name if this is for another student.`,
        variant: "destructive",
      });
      return;
    }

    // Last step before Stripe: log in or create an account.
    const contact = { parentEmail: parentEmail.trim(), childName: properName(childName), parentName: parentName.trim() };
    if (session?.configured && !session.user) {
      goToLoginBeforePaying(contact);
      return;
    }

    // Go directly to Stripe checkout
    setIsLoading(true);
    setPaymentStatus('pending');
    
    try {
      // "Edit info" can change who it's for after the form was sent.
      const sent = useGoogleForm ? [] : savedForms().filter((f) => f.location === currentLocation && (!f.owner || f.owner === account) && sameWeeks(f.weeks, cart.map((i) => i.weekId))).sort((a, b) => b.at - a.at);
      if (sent.length && !sent.some((f) => sameName(f.contact.childName, contact.childName))) {
        const answers = await resendWithName(currentLocation, sent[0].answers, contact.childName);
        forgetForm(sent[0]);
        saveForm({ owner: account, location: currentLocation, contact, answers });
      }
      // Only which weeks and how they're paid: the server works out the price.
      const response = await apiRequest('POST', '/api/create-checkout-session', {
        cartItems: cart.map(({ weekId, paymentType }) => ({ weekId, paymentType })),
        code: CartManager.priced().problem ? undefined : CartManager.getAppliedCodeDisplay() || undefined,
        parentEmail: contact.parentEmail,
        childName: contact.childName,
        parentName: contact.parentName || undefined,
        payWith: byZelle ? 'zelle' : 'card',
      });
      
      const data = await response.json();
      
      if (data.url) noteWentToPay(contact.childName);
      if (data.url && byZelle) {
        // The next page says what to send. The cart and form stay until the money comes in.
        noteFormPaying(currentLocation, contact.childName, account, { zelle: new URL(data.url).searchParams.get('id') ?? '' });
        localStorage.removeItem('registration-session-id');
        window.location.href = data.url;
      } else if (data.url) {
        noteFormPaying(currentLocation, contact.childName, account, 'card');
        // Play a brief success-checkmark transition, then redirect to Stripe.
        setCheckoutTransition(true);
        setTimeout(() => {
          window.location.href = data.url;
        }, 1200);
      } else {
        throw new Error('No checkout URL received');
      }
    } catch (error) {
      setPaymentStatus('none');
      // Logged out since the page loaded.
      if (error instanceof Error && error.message.includes('AUTH_REQUIRED')) {
        goToLoginBeforePaying(contact);
        return;
      }
      toast({
        title: "Payment Error",
        description: error instanceof ApiError ? error.message : serverMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Back from logging in: restore the details and carry on to payment.
  useEffect(() => {
    const details = takeResumeDetails();
    if (!details) return;
    setParentEmail(details.parentEmail);
    setChildName(details.childName);
    setParentName(details.parentName);
    setShowForm(true);
    setFormSubmitted(true);
    setIsResuming(true);
  }, []);
  useEffect(() => {
    if (!isResuming || !session?.user || !formSubmitted || cart.length === 0) return;
    setIsResuming(false);
    void proceedToPayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isResuming, session, formSubmitted, cart]);

  const startPaymentMonitoring = (sessionId: string) => {
    let checkCount = 0;
    const maxChecks = 60; // Check for 5 minutes (5 second intervals)
    
    statusCheckIntervalRef.current = setInterval(async () => {
      checkCount++;
      
      try {
        const response = await apiRequest('GET', `/api/payment-status/${sessionId}`);
        const data = await response.json();
        
        if (data.status === 'paid') {
          setPaymentStatus('completed');
          clearInterval(statusCheckIntervalRef.current!);
          
          // Clear cart and show success
          CartManager.clearCart();
          // Force navigation to update immediately
          window.dispatchEvent(new Event('cartUpdated'));
          toast({
            title: "Payment Successful!",
            description: "Your registration has been completed. You will receive a confirmation email shortly.",
          });
          
          // Refresh the page after a short delay
          setTimeout(() => {
            window.location.reload();
          }, 2000);
          
        } else if (data.sessionStatus === 'expired' || checkCount >= maxChecks) {
          setPaymentStatus('incomplete');
          clearInterval(statusCheckIntervalRef.current!);
        }
      } catch (error) {
        if (checkCount >= maxChecks) {
          setPaymentStatus('incomplete');
          clearInterval(statusCheckIntervalRef.current!);
        }
      }
    }, 5000); // Check every 5 seconds
    
    // Also listen for window focus to check immediately when user returns
    const handleFocus = async () => {
      if (paymentWindowRef.current?.closed) {
        try {
          const response = await apiRequest('GET', `/api/payment-status/${sessionId}`);
          const data = await response.json();
          
          if (data.status === 'paid') {
            setPaymentStatus('completed');
            clearInterval(statusCheckIntervalRef.current!);
            CartManager.clearCart();
            // Force navigation to update immediately
            window.dispatchEvent(new Event('cartUpdated'));
            toast({
              title: "Payment Successful!",
              description: "Your registration has been completed.",
            });
            setTimeout(() => window.location.reload(), 2000);
          } else {
            setPaymentStatus('incomplete');
          }
        } catch (error) {
          setPaymentStatus('incomplete');
        }
        
        window.removeEventListener('focus', handleFocus);
        clearInterval(statusCheckIntervalRef.current!);
      }
    };
    
    window.addEventListener('focus', handleFocus);
  };


  const scrollToForm = () => goTo('registration-form');

  const openForm = () => {
    setShowForm(true);
    goTo('registration-form', 150);
  };

  // The phone's one button: the form, then contact details if they're missing, then payment.
  const haveContact = Boolean(parentEmail.trim() && childName.trim());
  const payLabel = mustChoose ? 'Choose how to pay' : byZelle ? 'Pay with Zelle' : 'Proceed to Checkout';
  const nextLabel = isLoading ? 'Processing...' : !formSubmitted ? 'Fill out form' : !haveContact ? 'Enter Contact Info' : payLabel;
  const nextOnPhone = () => {
    setShowMobileCart(false);
    if (!formSubmitted) openForm();
    else if (!haveContact) setShowContactModal(true);
    else void proceedToPayment();
  };

  const cartItems = CartManager.getCartItems();
  // One bar at a time along the bottom: to the form, submit it (in the form itself), then pay.
  const showFormButton = WEEKS_ANNOUNCED && cartItems.length > 0 && !formSubmitted && !formInView;
  const showCheckoutButton = WEEKS_ANNOUNCED && cartItems.length > 0 && formSubmitted;
  const hasBar = showFormButton || showCheckoutButton || submitBar;
  const barCart = (
    <button type="button" onClick={() => setShowMobileCart(true)} aria-label="Open cart" className="grid h-14 w-14 shrink-0 place-items-center rounded-lg border-2 border-white focus-visible:outline-white lg:hidden">
      <ShoppingCart size={22} aria-hidden />
    </button>
  );
  const cartSubtotal = CartManager.getCartSubtotal();
  const discountAmount = CartManager.getDiscountAmount();
  const cartTotal = CartManager.getCartTotal();
  const freeTest = CartManager.isFreeTest();
  const feeNote = mustChoose ? (freeTest ? FREE_CHECKOUT_NOTE : 'Cards have a 3.6% fee. Zelle has no fee.') : byZelle ? (freeTest ? "Testing: you'll send just $1." : 'No card fee') : freeTest ? FREE_CHECKOUT_NOTE : '+ 3.6% card fee at checkout';
  const payChoice = zelle && somethingToPay && formSubmitted ? <PayChoice value={payWith} ask={askPayWith} onChange={choosePayWith} /> : null;
  const hasDiscount = discountAmount > 0;

  const registrationFormBaseUrl = locationData[currentLocation].formUrl;
  const lexingtonFormFallback =
    "https://docs.google.com/forms/d/e/1FAIpQLSdHXYEXmGe39_L3Uq8f-T0653oFF2DEGLQMBDgN0vDC4ox1hA/viewform?embedded=true";
  const formEmbedBase =
    registrationFormBaseUrl ??
    (currentLocation === "lexington" ? lexingtonFormFallback : undefined);
  const registrationIframeSrc =
    formEmbedBase &&
    (() => {
      const base = formEmbedBase;
      if (base.includes("typeform.com")) return base;
      const entryId = locationData[currentLocation].formSessionIdEntryId;
      if (!entryId) return base;
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}entry.${entryId}=${encodeURIComponent(sessionId)}`;
    })();

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
        }
      });
    }, {
      threshold: 0.1,
      rootMargin: '0px 0px -50px 0px'
    });

    document.querySelectorAll('.reveal-in').forEach(el => {
      observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  // Show maintenance page if enabled (unless bypassed)
  if (MAINTENANCE_MODE && !bypassMaintenance) {
    return (
      <div className="min-h-screen bg-mist flex items-center justify-center p-4">
        <Panel className="max-w-lg w-full p-8 text-center">
          <div className="mb-6">
            <AlertTriangle className="w-16 h-16 text-amber-800 mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-ink mb-2">Under Maintenance</h1>
            <p className="text-ink/75">
              We're currently updating our registration system to serve you better. 
              Please check back in a few minutes.
            </p>
          </div>
          <div className="bg-mist rounded-lg p-4 mb-4">
            <p className="text-ink/75 text-sm">
              If you need immediate assistance, please email us at{' '}
              <a href="mailto:theacappellaworkshop@gmail.com" className="text-brand">
                theacappellaworkshop@gmail.com
              </a>
            </p>
          </div>
          <p className="text-ink/70 text-sm mb-3">Admin only:</p>
          <Button
            onClick={() => setBypassMaintenance(true)}
            className="w-full py-6 text-lg font-semibold bg-brand hover:bg-brand-deep text-white border-0"
          >
            Admin access — View registration
          </Button>
          <p className="text-ink/70 text-sm mt-6">We apologize for any inconvenience.</p>
        </Panel>
      </div>
    );
  }

  const { pricing } = locationData[currentLocation];
  const paymentOptions = (
    <p className="w-full text-ink/85 lg:text-lg">
      Pay in full, or save a spot with a non-refundable ${pricing.deposit} deposit. We'll email you an invoice for the rest.{zelle && ' You can pay by card or Zelle.'}
    </p>
  );

  return (
    <div className="min-h-screen pb-36 lg:pb-24">
      {/* With weeks open, choosing one is the first thing on the page. */}
      {!WEEKS_ANNOUNCED && <PageBanner
        eyebrow={`${SEASON} · Lexington`}
        image={bannerImg}
        imageClassName="object-[50%_34%]"
        title={`Register for ${SEASON}`}
      />}
      <div className={`wrap lg:pb-6 flex flex-col items-center lg:items-stretch ${WEEKS_ANNOUNCED ? "pt-5 lg:pt-8" : "pt-10 lg:pt-16"}`}>
        {/* Payment Status Messages */}
        {paymentStatus === 'pending' && (
          <Panel className="p-6 mb-8 w-full max-w-3xl lg:max-w-none">
            <div className="text-center">
              <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-mist flex items-center justify-center">
                <AlertTriangle className="w-6 h-6 text-brand" />
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">Payment In Progress</h3>
              <p className="text-brand">
                Complete your payment in the new tab that opened. Don't close this page - we're monitoring your payment status.
              </p>
            </div>
          </Panel>
        )}

        {paymentStatus === 'incomplete' && (
          <Panel className="p-6 mb-8 w-full max-w-3xl lg:max-w-none">
            <div className="text-center">
              <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-amber-50 flex items-center justify-center">
                <X className="w-6 h-6 text-amber-800" />
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">Payment Not Completed</h3>
              <p className="text-amber-800 mb-4">
                It looks like you closed the payment window or the payment wasn't completed. Your items are still in your cart.
              </p>
              <button
                onClick={() => setPaymentStatus('none')}
                className="px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-deep transition-colors"
              >
                Try Again
              </button>
            </div>
          </Panel>
        )}

        {paymentStatus === 'completed' && (
          <Panel className="p-6 mb-8 w-full max-w-3xl lg:max-w-none">
            <div className="text-center">
              <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-emerald-50 flex items-center justify-center">
                <Tag className="w-6 h-6 text-emerald-800" />
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">Payment Successful!</h3>
              <p className="text-emerald-800">
                Thank you for your registration! You'll receive a confirmation email shortly.
              </p>
            </div>
          </Panel>
        )}

        {!WEEKS_ANNOUNCED && (
          <div className="mb-12 w-full max-w-3xl border-t-4 border-brand bg-mist px-6 py-10 lg:max-w-none lg:px-12 lg:py-14">
            <h2 className="display text-3xl text-brand lg:text-[2.6rem]">{WEEKS_COMING_SOON}</h2>
            <p className="mt-4 max-w-2xl text-lg">
              Registration will open here once dates are posted. Questions? Email{' '}
              <a href="mailto:theacappellaworkshop@gmail.com" className="link-drawn font-bold text-brand [overflow-wrap:anywhere]">theacappellaworkshop@gmail.com</a>
            </p>
          </div>
        )}

        {!WEEKS_ANNOUNCED && paymentOptions}

        {WEEKS_ANNOUNCED && <div className="w-full max-w-3xl lg:max-w-none lg:grid lg:grid-cols-3 lg:gap-8 xl:gap-12">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-14 lg:space-y-20 w-full">
            {/* Step 1: Choose Weeks */}
            <section id="choose-weeks" className="w-full scroll-mt-28">
              {!showForm && lastForms('mb-7')}
              <h1 className="font-bold leading-snug text-brand-second">Register for {SEASON}</h1>
              <h2 className="display mt-1 text-[1.625rem] text-brand sm:text-3xl lg:text-4xl">Step 1: Choose Your Week(s)</h2>
              <div className="mb-5 mt-2">{paymentOptions}</div>
              {WEEKS.some((week) => isFreeWeek(week.id)) && <p className="-mt-2 mb-5 rounded-lg bg-mist px-4 py-2 text-base"><strong>Testing:</strong> these prices are only for practice. Checkout is free.</p>}
              {/* On a computer this is in the cart, next to the weeks. */}
              {campers.length > 0 && <div className="mb-5 rounded-lg border border-line p-4 sm:p-5 lg:hidden"><ChildChooser {...chooser} /></div>}
              <motion.div
                className="grid gap-4 w-full lg:gap-5"
                variants={staggerList}
                initial="hidden"
                animate="show"
              >
                {ORDERED_WEEKS.map(({ week, number }) => {
                  // A week that has already started is closed by date, whatever
                  // its capacity — that check comes first.
                  const weekStatus = getWeekStatus(week.id);
                  const isClosed = weekStatus !== 'upcoming';
                  const isFull = !isClosed && week.status === 'full';
                  return (
                  <div key={week.id} id={`week-${week.id}`} className="min-w-0 scroll-mt-28">
                  <InteractiveCard variants={riseItem}>
                  <Panel
                    className={`p-4 sm:p-5 week-card ${CartManager.isInCart(week.id) ? 'selected' : ''} `}
                    aria-disabled={isClosed || undefined}
                  >
                    <div className="mb-3.5">
                      <div className="sm:flex sm:items-baseline sm:justify-between sm:gap-6">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <h3 className={`text-xl font-bold ${isClosed ? 'text-ink/75' : 'text-brand'}`}>{week.name ?? <>Week {number}: <span className="font-normal">{week.label}</span></>}</h3>
                          {isClosed && (
                            <span className="px-2.5 py-1 text-sm font-bold bg-mist text-ink/75 border border-line rounded-full">
                              {weekStatus === 'in-progress' ? 'In session' : 'Completed'}
                            </span>
                          )}
                          {isFull && (
                            <span className="px-2.5 py-1 text-sm font-bold bg-red-50 text-red-700 border border-red-200 rounded-full">
                              Full
                            </span>
                          )}
                        </div>
                          <div className="mt-1 min-w-0 sm:mt-0">
                            <span className="flex items-start gap-2 text-base text-ink/75">
                              <MapPin className="mt-1 h-4 w-4 shrink-0" />
                              {week.venue === week.address ? `Location: ${week.venue.toLowerCase()}` : `${week.venue} - ${week.address}`}
                            </span>
                          </div>
                      </div>
                    </div>
                    
                    {/* Payment Options */}
                    {isClosed ? (
                      <div className="rounded-lg bg-mist p-5 sm:p-6">
                        <p className="text-ink/75 font-semibold mb-1">
                          {weekStatus === 'in-progress'
                            ? 'This week is already in session'
                            : 'This week has finished'}
                        </p>
                        <p className="text-ink/70 text-sm">
                          Registration is closed. Pick one of the remaining weeks, or email{' '}
                          <a href="mailto:theacappellaworkshop@gmail.com" className="break-words text-brand-second underline [overflow-wrap:anywhere]">
                            theacappellaworkshop@gmail.com
                          </a>{' '}
                          with any questions.
                        </p>
                      </div>
                    ) : booked.has(week.id) ? (
                      <p className="flex items-center gap-3 rounded-lg bg-mist p-5 font-bold text-brand sm:p-6">
                        <CheckCircle2 className="h-6 w-6 shrink-0 text-brand-third" aria-hidden /> {pickedCamper!.name} is already signed up for this week
                      </p>
                    ) : isFull ? (
                      <div className="rounded-lg bg-mist p-5 sm:p-6">
                        <p className="text-ink font-semibold mb-1">This week is full</p>
                        <p className="text-ink/75 text-sm">
                          Email{' '}
                          <a href="mailto:theacappellaworkshop@gmail.com" className="break-words text-brand-second underline [overflow-wrap:anywhere]">
                            theacappellaworkshop@gmail.com
                          </a>{' '}
                          to join the waitlist.
                        </p>
                      </div>
                    ) : (
                    <div className={`grid gap-3 sm:gap-4 ${week.price > 0 ? "grid-cols-2" : "sm:grid-cols-2"}`}>
                      <div className="flex flex-col rounded-lg bg-mist p-3 sm:p-4">
                        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between">
                          <span className="font-semibold text-ink">{week.price === 0 ? 'Free' : 'Full Payment'}</span>
                          <span className="text-2xl font-bold text-ink">${week.price}</span>
                        </div>
                        <p className="mb-3 mt-0.5 flex-1 text-[0.9375rem] leading-snug text-ink/75">{week.price === 0 ? 'Nothing to pay today' : 'Pay it all now'}</p>
                        <AddToCartButton
                          inCart={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'full'}
                          onClick={() => {
                            if (CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'full') {
                              removeWeekFromCart(week.id);
                            } else {
                              addWeekToCart(week.id, 'full');
                            }
                          }}
                          colorClass={
                            CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'full'
                              ? 'bg-white text-brand ring-2 ring-inset ring-brand'
                              : 'bg-brand hover:bg-brand-deep text-white transition-colors'
                          }
                        />
                      </div>
                      
                      {week.price > 0 && <div className="flex flex-col rounded-lg bg-mist p-3 sm:p-4">
                        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between">
                          <span className="font-semibold text-ink">Deposit</span>
                          <span className="text-2xl font-bold text-ink">${DEPOSIT_DOLLARS}</span>
                        </div>
                        <p className="mb-3 mt-0.5 flex-1 text-[0.9375rem] leading-snug text-ink/75">${week.price - DEPOSIT_DOLLARS} later</p>
                        <AddToCartButton
                          inCart={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'deposit'}
                          onClick={() => {
                            if (CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'deposit') {
                              removeWeekFromCart(week.id);
                            } else {
                              addWeekToCart(week.id, 'deposit');
                            }
                          }}
                          colorClass={
                            CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'deposit'
                              ? 'bg-white text-brand ring-2 ring-inset ring-brand'
                              : 'bg-brand hover:bg-brand-deep text-white transition-colors'
                          }
                        />
                      </div>}
                    </div>
                    )}
                  </Panel>
                  </InteractiveCard>
                  </div>
                  );
                })}
              </motion.div>
              {campers.length === 0 && <div className="mt-5 rounded-lg border border-line p-4 sm:p-5 lg:hidden"><ChildChooser {...chooser} /></div>}
            </section>

            {/* Step 2: Registration Form - Only show after weeks are selected */}
            {showForm && (
              <motion.section
                id="registration-form"
                className={`w-full scroll-mt-28 ${formSubmitted ? "" : "min-h-screen"}`}
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, ease: [0.23, 1, 0.32, 1] }}
              >
                <motion.h2
                  className="display text-2xl lg:text-3xl mb-2 text-brand"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1], delay: 0.1 }}
                >
                  Step 2: Complete Registration Form
                </motion.h2>
                <p className="mb-8 text-lg">
                  <button type="button" onClick={() => goTo('choose-weeks')} className="link-drawn py-2 font-bold text-brand">Add another week</button>
                </p>

                {!useGoogleForm && lastForms('mb-6')}
                {lastForm && !formSubmitted && !useGoogleForm && (
                  <p role="status" className="mb-6 rounded-xl bg-mist px-5 py-4 text-lg"><strong className="text-brand">We filled this in from last time.</strong> Your weeks changed, so please check it and submit it again.</p>
                )}

                {formSubmitted && (
                  <Panel className={`px-6 pb-4 pt-6 sm:px-8 sm:pb-5 sm:pt-8 ${useGoogleForm ? 'mb-6' : ''}`}>
                    <p role="status" className="flex items-center gap-3 text-xl font-black text-brand">
                      <CheckCircle2 className="h-6 w-6 shrink-0 text-brand-third" aria-hidden /> Form submitted
                    </p>
                    {parentEmail.trim() && childName.trim() ? (
                      <>
                        <dl className="mt-6 border-t border-line">
                          {[
                            ['Student', properName(childName)],
                            ['Email', session?.user?.email ?? parentEmail],
                            ...cartItems.map((item) => [item.label, `$${item.price} ${item.paymentType === 'deposit' ? 'deposit' : 'in full'}`]),
                            ...(cartItems.length > 1 || hasDiscount || freeTest ? [['Total', `$${cartTotal.toFixed(2)}`]] : []),
                          ].map(([label, value], i) => (
                            <div key={i} className="flex flex-wrap justify-between gap-x-6 border-b border-line py-4">
                              <dt>{label}</dt>
                              <dd className="min-w-0 break-words font-bold">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        <button type="button" onClick={() => setShowContactModal(true)} className="mx-auto mt-2 block px-4 py-2 font-bold text-brand">
                          Edit info
                        </button>
                        {payChoice && <div id="pay-choice" className="mb-4 mt-2">{payChoice}</div>}
                      </>
                    ) : (
                      <BrandButton className="mt-6 w-full" onClick={() => setShowContactModal(true)}>Enter Contact Info to Checkout</BrandButton>
                    )}
                  </Panel>
                )}

                {(useGoogleForm || !formSubmitted) && <Panel className="-mx-6 rounded-none border-x-0 py-6 sm:mx-0 sm:rounded-lg sm:border-x sm:p-8">
                  {!useGoogleForm && !formSubmitted && (
                    <div className="px-6 sm:px-0">
                      <RegistrationForm
                        key={`${currentLocation}|${pickedCamper?.id ?? 'new'}|${lastForm?.at ?? ''}`}
                        last={lastForm?.answers}
                        problemWith={(name) => {
                          const { known, already } = alreadyBooked(name);
                          return already.length ? `${known!.name} already has ${already.map((w) => w.weekLabel).join(' and ')}. Enter the other student's name, or take that week out of your cart.` : undefined;
                        }}
                        child={pickedCamper?.name}
                        location={currentLocation}
                        cart={cart}
                        parent={{ email: session?.user?.email ?? "", name: session?.user?.name ?? "" }}
                        onUseGoogle={showGoogleForm}
                        onBar={setSubmitBar}
                        onDone={(contact, answers) => {
                          saveForm({ owner: account, location: currentLocation, contact, answers });
                          setSaved(savedForms());
                          setParentEmail(contact.parentEmail);
                          setChildName(contact.childName);
                          setParentName(contact.parentName);
                          setFormSubmitted(true);
                          setTimeout(() => scrollToForm(), 100);
                        }}
                      />
                    </div>
                  )}

                  {useGoogleForm && <>
                  <p className="text-ink/85 mb-4 px-6 sm:px-0">Fill out the form below. After you submit, a popup will appear to confirm your details before checkout.</p>
                  <div className="overflow-hidden border-y border-line bg-mist sm:rounded-lg sm:border-x">
                    {registrationIframeSrc ? (
                      <>
                        <div className="flex items-center gap-2 px-6 py-2.5 border-b border-line sm:px-4 bg-mist">
                          <span className="text-sm text-ink/70">Secure registration form</span>
                        </div>
                        <iframe
                          title="Registration form"
                          src={registrationIframeSrc}
                          width="100%"
                          frameBorder="0"
                          marginHeight={0}
                          marginWidth={0}
                          className={`block w-full max-w-full border-0 bg-white transition-[height] duration-500 ease-out ${formSubmitted ? "h-80" : "h-[75vh] min-h-[520px] max-h-[860px]"}`}
                          onLoad={handleIframeLoad}
                        >
                          Loading…
                        </iframe>
                      </>
                    ) : (
                      <div className="rounded bg-amber-50 border border-amber-300 p-4 text-sm text-amber-800">
                        <p className="font-semibold">The registration form isn't set up for this location yet. Please email theacappellaworkshop@gmail.com.</p>
                      </div>
                    )}
                  </div>
                  </>}

                  {useGoogleForm && !formSubmitted && (
                    <p className="text-center text-ink/70 text-sm mt-3 px-6 sm:px-0">
                      Already submitted the form but it wasn't detected?{' '}
                      <button
                        onClick={() => {
                          setFormSubmitted(true);
                          setShowContactModal(true);
                          setAutoFillFailed(true);
                        }}
                        className="text-brand underline"
                      >
                        Click here to confirm manually
                      </button>
                    </p>
                  )}
                </Panel>}
              </motion.section>
            )}
          </div>

          {/* Cart Sidebar - Hidden on mobile */}
          <div className="hidden lg:block lg:col-span-1 mt-12 lg:mt-0">
            <StickyPanel room={hasBar ? 108 : 24} className="px-6 py-5">
              <h3 className="mb-3 text-2xl font-black text-brand">Your Cart</h3>
              <ChildChooser {...chooser} className="border-t border-line mb-4 pt-4" />
              <div className="border-t border-line mb-4">
                {cartItems.length === 0 ? (
                  <p className="pt-5 text-ink/75">No weeks selected</p>
                ) : (
                  <AnimatePresence initial={false}>
                  {cartItems.map(item => (
                    <motion.div
                      key={item.weekId}
                      variants={cartRow}
                      initial="hidden"
                      animate="show"
                      exit="exit"
                      className="flex items-start justify-between gap-3 overflow-hidden border-b border-line py-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">{item.label}</p>
                        <p className="text-base text-ink/75">{item.paymentType === 'deposit' ? 'Deposit' : 'Full payment'}</p>
                      </div>
                      <span className="font-bold tabular-nums">${item.price}</span>
                      <motion.button
                        whileTap={{ scale: 0.85 }}
                        onClick={() => removeWeekFromCart(item.weekId)}
                        className="-mr-1.5 rounded p-1.5 text-ink/70 transition-colors hover:bg-mist hover:text-red-700"
                        aria-label={`Remove ${item.label}`}
                      >
                        <X size={16} />
                      </motion.button>
                    </motion.div>
                  ))}
                  </AnimatePresence>
                )}
              </div>
              
              {/* Contact info status */}
              {cartItems.length > 0 && showForm && (
                <div className="space-y-4 mb-4">
                  {!formSubmitted || (parentEmail.trim() && childName.trim()) ? null : (
                    <div className="space-y-3">
                      <div className="bg-amber-50 border border-amber-300 rounded-lg p-3">
                        <p className="text-amber-800 text-sm font-medium">Contact info needed</p>
                        <p className="text-ink/70 text-sm mt-1">Click below to enter your details</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowContactModal(true)}
                        className="w-full py-2 px-4 rounded-lg text-white font-medium transition-colors bg-brand hover:bg-brand-deep"
                      >
                        Enter Contact Info
                      </button>
                    </div>
                  )}

                  <PromoReferralCodeField
                    promoCode={promoCode}
                    onPromoCodeChange={setPromoCode}
                    promoError={promoError}
                    onSubmit={handlePromoCodeSubmit}
                    onRemove={handleRemovePromo}
                    isApplying={isApplyingCode}
                    variant="sidebar"
                  />
                </div>
              )}
              
              <div>
                {hasDiscount && (
                  <div className="mb-2 flex justify-between text-base text-emerald-800">
                    <span>Discount ({CartManager.getAppliedCodeDisplay()})</span>
                    <span>-${discountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="mb-1 flex justify-between text-xl font-bold">
                  <span className="text-ink">Total</span>
                  <span className="text-ink">${cartTotal.toFixed(2)}</span>
                </div>
                <p className="mb-3 text-sm text-ink/75">{feeNote}</p>
                <div className="space-y-3">
                  {/* The bar along the bottom has this button too. */}
                  {hasBar ? null : !formSubmitted ? (
                    <Button
                      className="w-full bg-brand hover:bg-brand-deep text-white border-0 rounded-lg py-3 font-semibold"
                      onClick={openForm}
                      disabled={cart.length === 0}
                    >
                      Fill out form
                    </Button>
                  ) : (
                    <Button
                      className="w-full bg-brand hover:bg-brand-deep text-white border-0 rounded-lg py-3 font-semibold"
                      onClick={() => {
                        if (parentEmail.trim() && childName.trim()) {
                          proceedToPayment();
                        } else {
                          setShowContactModal(true);
                        }
                      }}
                      disabled={cart.length === 0 || isLoading}
                      data-testid="button-checkout"
                    >
                      {isLoading ? (
                        <span className="inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Processing…</span>
                      ) :
                       !parentEmail.trim() || !childName.trim() ? 'Enter Contact Info' :
                       payLabel}
                    </Button>
                  )}
                  {cartItems.length > 1 && <button type="button" onClick={clearCart} className="mx-auto block px-4 py-1.5 font-bold text-brand hover:underline">Clear Cart</button>}
                </div>
              </div>
            </StickyPanel>
          </div>
        </div>}

      </div>

      {/* Mobile Cart Drawer */}
      <AnimatePresence>
      {showMobileCart && (
        <motion.div
          variants={backdrop}
          initial="hidden"
          animate="show"
          exit="exit"
          className="lg:hidden fixed inset-0 z-50"
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-ink/60"
            onClick={() => setShowMobileCart(false)}
          />
          {/* Drawer */}
          <motion.div
            variants={drawerPanel}
            initial="hidden"
            animate="show"
            exit="exit"
            className="absolute bottom-0 left-0 right-0 bg-white border-t border-line rounded-t-2xl max-h-[88dvh] overflow-y-auto">
            <div className="p-4 border-b border-line flex justify-between items-center sticky top-0 z-10 bg-white">
              <h3 className="text-xl font-bold text-ink">Your Cart</h3>
              <button
                onClick={() => setShowMobileCart(false)}
                aria-label="Close cart"
                className="-mr-2 grid h-11 w-11 place-items-center text-ink/75 hover:text-ink"
              >
                <X size={24} />
              </button>
            </div>
            <div className="p-4 space-y-4">
              {/* Cart Items */}
              <div className="divide-y divide-line">
                {cartItems.map(item => (
                  <div key={item.weekId} className="flex items-center gap-3 py-2 first:pt-0">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">{item.label}</p>
                      <p className="text-base text-ink/75">{item.paymentType === 'deposit' ? 'Deposit' : 'Full payment'}</p>
                    </div>
                    <span className="font-bold tabular-nums">${item.price}</span>
                    <button
                      onClick={() => {
                        removeWeekFromCart(item.weekId);
                        if (cartItems.length === 1) setShowMobileCart(false);
                      }}
                      className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded text-ink/70 transition-colors hover:text-red-700"
                      aria-label={`Remove ${item.label}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>

              <ChildChooser {...chooser} />

              {/* Contact from form - Mobile */}
              {showForm && (
                <div className="border-t border-line pt-4 space-y-4">
                  {!formSubmitted ? null : parentEmail.trim() && childName.trim() && !showManualEntry ? (
                    <div className="flex items-center gap-3">
                      <p className="min-w-0 flex-1 break-words text-base"><strong>{properName(childName)}</strong><span className="block text-ink/75">{parentEmail}</span></p>
                      <button type="button" onClick={() => setShowManualEntry(true)} className="px-2 py-2 font-bold text-brand">Edit</button>
                    </div>
                  ) : !showManualEntry ? (
                    <div className="space-y-3">
                      <div className="bg-mist border border-line rounded-lg p-3">
                        <div className="flex items-center space-x-2">
                          <div className="animate-spin h-4 w-4 border-2 border-brand border-t-transparent rounded-full"></div>
                          <p className="text-brand text-sm">Waiting for your info from the form...</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowManualEntry(true)}
                        className="w-full py-2 px-4 border border-line rounded text-ink/75 hover:bg-mist-deep text-sm transition-colors"
                      >
                        Or enter details manually
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-ink/75 text-sm">Enter your contact info:</p>
                      <Input
                        value={childName}
                        onChange={(e) => setChildName(e.target.value)}
                        placeholder="Student's name"
                        className="bg-white border-line text-ink placeholder:text-ink/60"
                      />
                      <Input
                        type="email"
                        value={parentEmail}
                        onChange={(e) => setParentEmail(e.target.value)}
                        placeholder="parent@example.com"
                        className="bg-white border-line text-ink placeholder:text-ink/60"
                      />
                      <Input
                        value={parentName}
                        onChange={(e) => setParentName(e.target.value)}
                        placeholder="Parent name"
                        className="bg-white border-line text-ink placeholder:text-ink/60"
                      />
                    </div>
                  )}

                  <PromoReferralCodeField
                    promoCode={promoCode}
                    onPromoCodeChange={setPromoCode}
                    promoError={promoError}
                    onSubmit={handlePromoCodeSubmit}
                    onRemove={handleRemovePromo}
                    isApplying={isApplyingCode}
                    variant="sidebar"
                  />
                </div>
              )}

              {/* Total */}
              <div className="sticky bottom-0 -mx-4 !-mb-4 border-t border-line bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
                {hasDiscount && (
                  <div className="mb-2 flex justify-between text-base text-emerald-800">
                    <span>Discount ({CartManager.getAppliedCodeDisplay()})</span>
                    <span>-${discountAmount.toFixed(2)}</span>
                  </div>
                )}
                {payChoice && <div className="mb-4">{payChoice}</div>}
                <div className="flex justify-between text-xl font-bold">
                  <span className="text-ink">Total</span>
                  <span className="text-ink">${cartTotal.toFixed(2)}</span>
                </div>
                <p className="mb-3 text-sm text-ink/75">{feeNote}</p>
                <Button className="h-12 w-full rounded-lg border-0 bg-brand text-lg font-semibold text-white hover:bg-brand-deep" onClick={nextOnPhone} disabled={isLoading}>
                  {nextLabel}
                </Button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Phones: the cart and the next step, always in reach */}
      {cartItems.length > 0 && !hasBar && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex gap-3 border-t border-line bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 lg:hidden">
          <button
            type="button"
            onClick={() => setShowMobileCart(true)}
            aria-label={`Open cart, ${cartItems.length} week${cartItems.length === 1 ? '' : 's'}`}
            className="flex h-12 shrink-0 items-center gap-2 rounded-lg border-2 border-brand px-4 font-bold text-brand"
          >
            <ShoppingCart size={20} aria-hidden /> {cartItems.length}
          </button>
          <Button
            className="h-12 flex-1 rounded-lg border-0 bg-brand text-lg font-semibold text-white hover:bg-brand-deep"
            onClick={nextOnPhone}
            disabled={isLoading}
          >
            {nextLabel}
          </Button>
        </div>
      )}

      {/* Once a week is in the cart: the way down to the form, on every screen */}
      <NextBar show={showFormButton} status={`${cartItems.length} week${cartItems.length === 1 ? '' : 's'} in your cart`}>
        {barCart}
        <button type="button" onClick={openForm} data-testid="button-to-form" className={nextButton}>
          Next: fill out form <ArrowDown className="h-6 w-6 shrink-0 motion-safe:animate-bounce" strokeWidth={3} aria-hidden />
        </button>
      </NextBar>
      {/* Once the form is in: on to payment */}
      <NextBar show={showCheckoutButton} status="Form submitted">
        {barCart}
        <button type="button" onClick={nextOnPhone} disabled={isLoading} data-testid="button-checkout-bar" className={nextButton}>{nextLabel}</button>
      </NextBar>

      {/* Contact Info Modal - appears after form submission */}
      <AnimatePresence>
      {showContactModal && (
        <motion.div
          variants={backdrop}
          initial="hidden"
          animate="show"
          exit="exit"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-ink/60"
        >
          <motion.div
            variants={modalPanel}
            initial="hidden"
            animate="show"
            exit="exit"
            className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-lg border bg-white border-line">
            <div className="p-6">
              {/* Header */}
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-ink">
                  {autoFillFailed ? 'Enter Your Details' : 'Confirm Your Info'}
                </h2>
                <button
                  onClick={() => setShowContactModal(false)}
                  className="p-2 rounded-full hover:bg-mist-deep transition-colors"
                >
                  <X className="w-5 h-5 text-ink/75" />
                </button>
              </div>

              {/* Non-blocking auto-fill hint — fields stay usable underneath */}
              {isLoadingContact && (
                <div className="mb-4 p-3 rounded-lg bg-mist border border-line flex items-center gap-3">
                  <div className="w-5 h-5 flex-shrink-0 border-2 border-line border-t-brand rounded-full animate-spin" />
                  <p className="text-ink/75 text-sm flex-1">
                    Trying to auto-fill from your form submission… you can just enter your info below.
                  </p>
                  <button
                    onClick={() => setIsLoadingContact(false)}
                    className="text-ink/75 text-sm underline hover:text-ink/85 flex-shrink-0"
                    type="button"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Auto-fill Failed Warning */}
              {!isLoadingContact && autoFillFailed && (
                <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-300">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-5 h-5 text-amber-800 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="text-amber-800 font-medium text-sm">Couldn't auto-fill your info</p>
                      <p className="text-amber-800 text-sm mt-1">
                        Please enter the same email and student name you used in the Google Form.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Form Fields — always available so customers can enter info manually */}
              {(
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="modal-parent-email" className="text-ink/85 text-sm font-medium">
                      Parent/Guardian Email <span className="text-red-700">*</span>
                    </Label>
                    <Input
                      id="modal-parent-email"
                      type="email"
                      value={parentEmail}
                      onChange={(e) => setParentEmail(e.target.value)}
                      placeholder="parent@example.com"
                      className="mt-1.5 bg-white border-line text-ink placeholder:text-ink/60 focus:border-brand"
                      autoComplete="email"
                    />
                  </div>
                  
                  <div>
                    <Label htmlFor="modal-child-name" className="text-ink/85 text-sm font-medium">
                      Student Name <span className="text-red-700">*</span>
                    </Label>
                    <Input
                      id="modal-child-name"
                      type="text"
                      value={childName}
                      onChange={(e) => setChildName(e.target.value)}
                      placeholder="Student's full name"
                      className="mt-1.5 bg-white border-line text-ink placeholder:text-ink/60 focus:border-brand"
                    />
                  </div>
                  
                  <div>
                    <Label htmlFor="modal-parent-name" className="text-ink/85 text-sm font-medium">
                      Parent/Guardian Name
                    </Label>
                    <Input
                      id="modal-parent-name"
                      type="text"
                      value={parentName}
                      onChange={(e) => setParentName(e.target.value)}
                      placeholder="Your full name"
                      className="mt-1.5 bg-white border-line text-ink placeholder:text-ink/60 focus:border-brand"
                    />
                  </div>

                  <PromoReferralCodeField
                    promoCode={promoCode}
                    onPromoCodeChange={setPromoCode}
                    promoError={promoError}
                    onSubmit={handlePromoCodeSubmit}
                    onRemove={handleRemovePromo}
                    isApplying={isApplyingCode}
                    variant="modal"
                  />

                  {/* Cart Summary */}
                  <div className="mt-2 p-3 rounded-lg bg-mist border border-line">
                    <p className="text-ink/75 text-sm mb-2">Your selection:</p>
                    {cartItems.map(item => (
                      <div key={item.weekId} className="flex justify-between text-sm">
                        <span className="text-ink/85">{item.label}</span>
                        <span className="text-ink font-medium">${item.price}</span>
                      </div>
                    ))}
                    {hasDiscount && (
                      <>
                        <div className="mt-2 pt-2 border-t border-line flex justify-between text-sm text-ink/85">
                          <span>Subtotal</span>
                          <span>${cartSubtotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-sm text-emerald-800">
                          <span>Discount ({CartManager.getAppliedCodeDisplay()})</span>
                          <span>-${discountAmount.toFixed(2)}</span>
                        </div>
                      </>
                    )}
                    <div className="mt-2 pt-2 border-t border-line flex justify-between">
                      <span className="text-ink font-semibold">Total</span>
                      <span className="text-ink font-bold">${cartTotal.toFixed(2)}</span>
                    </div>
                    <p className="text-ink/70 text-sm mt-2">{feeNote}</p>
                  </div>

                  {/* Proceed Button */}
                  <Button
                    className={`w-full py-4 text-lg font-semibold rounded-lg transition-all ${
                      !parentEmail.trim() || !childName.trim()
                        ? 'bg-slate-500 cursor-not-allowed text-white'
                        : 'bg-brand hover:bg-brand-deep text-white'
                    }`}
                    onClick={() => {
                      if (parentEmail.trim() && childName.trim()) {
                        setShowContactModal(false);
                        proceedToPayment();
                      }
                    }}
                    disabled={!parentEmail.trim() || !childName.trim() || isLoading || isApplyingCode}
                  >
                    {isLoading ? 'Processing...' : isApplyingCode ? 'Applying code...' : mustChoose || byZelle ? payLabel : `Proceed to Checkout — $${cartTotal.toFixed(2)}`}
                  </Button>

                  <p className="text-center text-ink/70 text-sm">
                    * Use the same email and student name from your Google Form submission
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Deposit -> Full payment switch popup (discount only applies to full payment) */}
      <AnimatePresence>
      {pendingDiscountCode && (
        <motion.div
          variants={backdrop}
          initial="hidden"
          animate="show"
          exit="exit"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-ink/60"
        >
          <motion.div
            variants={modalPanel}
            initial="hidden"
            animate="show"
            exit="exit"
            className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-lg border bg-white border-line">
            {switchedToFull ? (
              <div className="p-6 text-center">
                <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-800" />
                </div>
                <h2 className="text-xl font-bold text-ink">
                  Successfully switched!
                </h2>
                <p className="text-ink/75 text-sm mt-2">
                  Your deposit is now a full payment and{' '}
                  <span className="font-semibold text-emerald-800">${pendingDiscountCode.saves} off</span>{' '}
                  has been applied with code{' '}
                  <span className="font-semibold text-ink">{pendingDiscountCode.code.code}</span>.
                </p>
                <Button
                  onClick={handleGoToPaymentAfterSwitch}
                  className="w-full mt-5 py-4 text-lg font-semibold rounded-lg bg-brand hover:bg-brand-deep text-white"
                >
                  Go to payment
                </Button>
              </div>
            ) : (
              <div className="p-6">
                <div className="flex items-start gap-3 mb-4">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                    <Tag className="w-5 h-5 text-emerald-800" />
                  </div>
                  <div className="flex-1">
                    <h2 className="text-lg font-bold text-ink">
                      Switch to full payment?
                    </h2>
                    <p className="text-ink/75 text-sm mt-1">
                      Code{' '}
                      <span className="font-semibold text-ink">{pendingDiscountCode.code.code}</span>{' '}
                      gives <span className="font-semibold text-emerald-800">${pendingDiscountCode.saves} off</span>,
                      but the discount only applies to the final (full) payment — not deposits.
                    </p>
                  </div>
                  <button
                    onClick={handleDismissDiscountPopup}
                    className="p-2 rounded-full hover:bg-mist-deep transition-colors flex-shrink-0"
                    aria-label="Close"
                  >
                    <X className="w-5 h-5 text-ink/75" />
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-mist border border-line mb-4">
                  <p className="text-ink/85 text-sm">
                    Switch your deposit to the full payment now to use this code and save{' '}
                    <span className="font-semibold text-emerald-800">${pendingDiscountCode.saves}</span>.
                  </p>
                </div>

                <div className="flex flex-col-reverse sm:flex-row gap-2">
                  <Button
                    onClick={handleCancelSwitchToFull}
                    className="flex-1 py-3 rounded-lg bg-mist hover:bg-mist-deep text-ink font-medium"
                  >
                    Pay with deposit
                  </Button>
                  <Button
                    onClick={handleConfirmSwitchToFull}
                    className="flex-1 py-3 rounded-lg bg-brand hover:bg-brand-deep text-white font-semibold"
                  >
                    Switch &amp; save ${pendingDiscountCode.saves}
                  </Button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Checkout transition — cool success checkmark before redirecting to Stripe */}
      <AnimatePresence>
        {checkoutTransition && (
          <motion.div
            variants={backdrop}
            initial="hidden"
            animate="show"
            exit="exit"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-white/95"
          >
            <motion.div
              variants={modalPanel}
              initial="hidden"
              animate="show"
              exit="exit"
              className="text-center px-8"
            >
              <div className="mx-auto mb-6 w-28 h-28 rounded-full bg-brand-third flex items-center justify-center text-white">
                <AnimatedCheck size={72} />
              </div>
              <h2 className="text-2xl font-bold text-ink mb-1">You're all set!</h2>
              <p className="text-ink/75">Taking you to secure checkout…</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

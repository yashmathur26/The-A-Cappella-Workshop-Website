import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, type Variants } from 'framer-motion';
import { Panel } from '@/components/ui/panel';
import { PageBanner } from '@/components/PageBanner';
import bannerImg from '@gallery/home/register.jpg';
import { InteractiveCard } from '@/components/ui/interactive-card';
import { AddToCartButton } from '@/components/ui/add-to-cart-button';
import { AnimatedCheck } from '@/components/ui/animated-check';
import { BrandButton } from '@/components/ui/brand-button';
import { CartManager, type AppliedCode, type CartItem } from '@/lib/cart';
import { getWeekStatus } from '@/lib/camp-weeks';
import { bookedWeeks, ChildCounter, ChildPicker, readChildCount, sameName, saveChildCount, type ChildCount, type PickedChild } from '@/components/ChildPicker';
import { api } from '@/lib/session';
import type { DashboardData } from '@shared/parent-forms';
import { SEASON, WEEKS_ANNOUNCED, WEEKS_COMING_SOON, FREE_CHECKOUT, FREE_CHECKOUT_NOTE } from '@/lib/season';
import { apiRequest } from '@/lib/queryClient';
import { goToLoginBeforePaying, isGuestCheckout, rememberGuestEmail, takeResumeDetails } from '@/lib/checkout-resume';
import { useSession } from '@/lib/session';
import { RegistrationForm } from '@/components/RegistrationForm';
import { useToast } from '@/hooks/use-toast';
import { useLocation as useWouterLocation } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Tag, X, AlertTriangle, MapPin, ShoppingCart, CheckCircle2, Loader2, CreditCard, FileText } from "lucide-react";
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

/** Glides there, or jumps for anyone who has asked their device for less motion (see index.css). */
const goTo = (id: string, wait = 0) => void window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), wait);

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
  const [isGuest] = useState(isGuestCheckout);
  const { data: session } = useSession();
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
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('week-flash');
      setTimeout(() => el.classList.remove('week-flash'), 1400);
    }, 350);
    return () => clearTimeout(t);
  }, []);

  // Past the banner to the first question, once we know what that is.
  const arrived = useRef(false);
  const firstStep = campers.length > 0 && !pickedCamper ? 'who' : 'choose-weeks';
  const ready = WEEKS_ANNOUNCED && Boolean(session) && !familyLoading;
  useEffect(() => {
    if (!ready || arrived.current) return;
    const timer = setTimeout(() => {
      arrived.current = true;
      // Not for a link to one week, or someone already reading or further along.
      if (!window.location.hash && window.scrollY < 10 && !document.getElementById('registration-form')) goTo(firstStep);
    }, 600);
    return () => clearTimeout(timer);
  }, [ready, firstStep]);
  // Pressing Register again while already here.
  useEffect(() => {
    const again = (e: MouseEvent) => {
      if (ready && (e.target as Element).closest?.('a[href="/camp-registration"]')) goTo(firstStep, 50);
    };
    document.addEventListener('click', again);
    return () => document.removeEventListener('click', again);
  }, [ready, firstStep]);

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
    // The form is filled in once for each child.
    setFormSubmitted(false);
    setChildName('');
  };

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
      // On to the form, after a moment to see "Added".
      setShowForm(true);
      goTo('registration-form', 600);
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

    const known = campers.find((c) => sameName(c.name, childName));
    const already = bookedWeeks(known).filter((w) => cart.some((item) => item.weekId === w.weekId));
    if (already.length) {
      toast({
        title: `${known!.name} is already signed up`,
        description: `${known!.name} already has ${already.map((w) => w.weekLabel).join(' and ')}. Remove it from your cart, or change the student's name if this is for another child.`,
        variant: "destructive",
      });
      return;
    }

    // Last step before Stripe: log in, create an account, or carry on as a guest.
    const contact = { parentEmail: parentEmail.trim(), childName: childName.trim(), parentName: parentName.trim() };
    if (session?.configured && !session.user && !isGuest) {
      goToLoginBeforePaying(contact);
      return;
    }

    if (isGuest && !session?.user) rememberGuestEmail(contact.parentEmail);

    // Go directly to Stripe checkout
    setIsLoading(true);
    setPaymentStatus('pending');
    
    try {
      // Only which weeks and how they're paid: the server works out the price.
      const response = await apiRequest('POST', '/api/create-checkout-session', {
        cartItems: cart.map(({ weekId, paymentType }) => ({ weekId, paymentType })),
        code: CartManager.priced().problem ? undefined : CartManager.getAppliedCodeDisplay() || undefined,
        parentEmail: contact.parentEmail,
        childName: contact.childName,
        parentName: contact.parentName || undefined,
        guest: isGuest && !session?.user ? true : undefined,
      });
      
      const data = await response.json();
      
      if (data.url) {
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
        description: serverMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Registering starts with signing in, or choosing to carry on as a guest.
  // While weeks are unannounced the page is only information, so it stays open.
  useEffect(() => {
    if (!session?.configured || session.user || isGuest) return;
    if (!WEEKS_ANNOUNCED && !session.preview) return;
    const here = window.location.pathname + window.location.search + window.location.hash;
    window.location.replace(`/login?next=${encodeURIComponent(here)}`);
  }, [session, isGuest]);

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
    if (!isResuming || !(session?.user || isGuest) || !formSubmitted || cart.length === 0) return;
    setIsResuming(false);
    void proceedToPayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isResuming, isGuest, session, formSubmitted, cart]);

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


  const scrollToForm = () => document.getElementById('registration-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const cartItems = CartManager.getCartItems();
  const cartSubtotal = CartManager.getCartSubtotal();
  const discountAmount = CartManager.getDiscountAmount();
  const cartTotal = FREE_CHECKOUT ? 0 : CartManager.getCartTotal();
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

  return (
    <div className="min-h-screen pb-24 lg:pb-0">
      <PageBanner
        eyebrow={`${SEASON} · Lexington`}
        image={bannerImg}
        imageClassName="object-[50%_34%]"
        title={`Register for ${SEASON}`}
      />
      <div className="wrap pb-20 pt-10 lg:pt-16 flex flex-col items-center lg:items-stretch">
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

        {/* Payment Options Explanation */}
        <Panel className="mb-14 w-full max-w-3xl p-6 sm:p-8 lg:mb-20 lg:max-w-none">
          <h2 className="mb-6 text-2xl font-black text-brand">Payment Options</h2>
          <div className="grid gap-6 text-ink/85 lg:grid-cols-2 lg:gap-12">
            <div className="flex items-start gap-4">
              <CreditCard className="w-5 h-5 text-brand shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Pay in Full ({locationData[currentLocation].pricing.fullText}/week)</p>
                <p className="mt-1 text-base text-ink/75">Complete payment today, with no additional fees or invoices.</p>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <FileText className="w-5 h-5 text-brand-second shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Pay Deposit (${locationData[currentLocation].pricing.deposit}/week)</p>
                <p className="mt-1 text-base text-ink/75">Secure your spot with a non-refundable deposit. We'll email you an invoice for the remaining {locationData[currentLocation].pricing.restText} prior to the start of the program.</p>
              </div>
            </div>
          </div>
        </Panel>
        
        {WEEKS_ANNOUNCED && campers.length > 0 && <ChildPicker campers={campers} picked={child} onPick={pickChild} onNext={() => goTo('choose-weeks', 200)} />}

        {WEEKS_ANNOUNCED && <div className="w-full max-w-3xl lg:max-w-none lg:grid lg:grid-cols-3 lg:gap-8 xl:gap-12">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-14 lg:space-y-20 w-full">
            {/* Step 1: Choose Weeks */}
            <section id="choose-weeks" className="w-full scroll-mt-28">
              <h2 className="display text-2xl lg:text-3xl mb-2 text-brand">Step 1: Choose Your Week(s)</h2>
              <p className="text-ink/85 mb-8 text-lg">Select your preferred weeks and payment option.</p>
              <ChildCounter className="mb-8 rounded-lg border border-line p-4 lg:hidden" count={childCount} name={childName.trim() || pickedCamper?.name || ''} onChange={changeChildCount} />
              <motion.div
                className="grid gap-6 w-full"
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
                    className={`p-6 sm:p-8 week-card ${CartManager.isInCart(week.id) ? 'selected' : ''} `}
                    aria-disabled={isClosed || undefined}
                  >
                    <div className="mb-6">
                      <div>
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
                          <div className="mt-2">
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
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="bg-mist rounded-lg p-5 sm:p-6">
                        <div className="mb-1 flex items-baseline justify-between">
                          <span className="font-semibold text-ink">{week.price === 0 ? 'Free' : 'Full Payment'}</span>
                          <span className="text-2xl font-bold text-ink">${week.price}</span>
                        </div>
                        <p className="text-base text-ink/75 mb-5">{week.price === 0 ? 'Nothing to pay today' : 'Pay today, no additional fees'}</p>
                        <AddToCartButton
                          inCart={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'full'}
                          disabled={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'deposit'}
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
                      
                      {week.price > 0 && <div className="bg-mist rounded-lg p-5 sm:p-6">
                        <div className="mb-1 flex items-baseline justify-between">
                          <span className="font-semibold text-ink">Deposit</span>
                          <span className="text-2xl font-bold text-ink">${DEPOSIT_DOLLARS}</span>
                        </div>
                        <p className="text-base text-ink/75 mb-5">${week.price - DEPOSIT_DOLLARS} remaining via invoice</p>
                        <AddToCartButton
                          inCart={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'deposit'}
                          disabled={CartManager.isInCart(week.id) && CartManager.getPaymentType(week.id) === 'full'}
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
            </section>

            {/* Step 2: Registration Form - Only show after weeks are selected */}
            {showForm && (
              <motion.section
                id="registration-form"
                className="min-h-screen w-full scroll-mt-28"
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
                  Want more than one week?{' '}
                  <button type="button" onClick={() => goTo('choose-weeks')} className="link-drawn py-2 font-bold text-brand">Choose another week</button>
                </p>

                {formSubmitted && (
                  <Panel className={`px-6 pb-4 pt-6 sm:px-8 sm:pb-5 sm:pt-8 ${useGoogleForm ? 'mb-6' : ''}`}>
                    <p role="status" className="flex items-center gap-3 text-xl font-black text-brand">
                      <CheckCircle2 className="h-6 w-6 shrink-0 text-brand-third" aria-hidden /> Form submitted
                    </p>
                    {parentEmail.trim() && childName.trim() ? (
                      <>
                        <dl className="mt-6 border-t border-line">
                          {[
                            ['Student', childName],
                            ['Email', session?.user?.email ?? parentEmail],
                            ...cartItems.map((item) => [item.label, `$${item.price} ${item.paymentType === 'deposit' ? 'deposit' : 'in full'}`]),
                            ...(cartItems.length > 1 || hasDiscount || FREE_CHECKOUT ? [['Total', `$${cartTotal.toFixed(2)}`]] : []),
                          ].map(([label, value], i) => (
                            <div key={i} className="flex flex-wrap justify-between gap-x-6 border-b border-line py-4">
                              <dt>{label}</dt>
                              <dd className="min-w-0 break-words font-bold">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        {cartItems.length > 0 && (
                          <BrandButton className="mt-8 !hidden w-full lg:!inline-flex" onClick={() => proceedToPayment()} disabled={isLoading} data-testid="button-checkout-form">
                            {isLoading ? 'Opening checkout…' : 'Proceed to Checkout'}
                          </BrandButton>
                        )}
                        <button type="button" onClick={() => setShowContactModal(true)} className="mx-auto mt-2 block px-4 py-2 font-bold text-brand">
                          Edit info
                        </button>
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
                        key={`${currentLocation}|${pickedCamper?.id ?? 'new'}`}
                        child={pickedCamper?.name}
                        location={currentLocation}
                        cart={cart}
                        parent={{ email: session?.user?.email ?? "", name: session?.user?.name ?? "" }}
                        onUseGoogle={showGoogleForm}
                        onDone={(contact) => {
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
            <Panel className="p-6 sticky top-28">
              <h3 className="mb-5 text-2xl font-black text-brand">Your Cart</h3>
              <div className="mb-6 border-t border-line">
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
                        <p className="text-base text-ink/75">{item.location ? `${item.location}, ` : ''}{item.paymentType === 'deposit' ? 'deposit' : 'full payment'}</p>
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
              
              <ChildCounter className="mb-6" count={childCount} name={childName.trim() || pickedCamper?.name || ''} onChange={changeChildCount} />

              {/* Contact info status */}
              {cartItems.length > 0 && showForm && (
                <div className="mb-6 space-y-4">
                  {!formSubmitted ? (
                    <p className="text-ink/75 text-sm">
                      {useGoogleForm ? 'Complete the registration form above. A popup will appear to confirm your info.' : 'Complete the registration form to continue.'}
                    </p>
                  ) : parentEmail.trim() && childName.trim() ? null : (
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
                  <div className="space-y-2 mb-4 text-sm">
                    <div className="flex justify-between text-ink/85">
                      <span>Subtotal:</span>
                      <span>${cartSubtotal.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-800">
                      <span>Discount ({CartManager.getAppliedCodeDisplay()}):</span>
                      <span>-${discountAmount.toFixed(2)}</span>
                    </div>
                  </div>
                )}
                <div className="mb-1 flex justify-between text-xl font-bold">
                  <span className="text-ink">Total:</span>
                  <span className="text-ink">${cartTotal.toFixed(2)}</span>
                </div>
                <p className="mb-6 text-sm text-ink/75">{FREE_CHECKOUT ? FREE_CHECKOUT_NOTE : '* 3.6% processing fee will be added at checkout'}</p>
                <div className="mb-6">
                  <p className="text-sm text-ink/75">
                    Want to avoid fees? Pay via Zelle or check — email us at{' '}
                    <a href="mailto:theacappellaworkshop@gmail.com" className="text-brand hover:underline">
                      theacappellaworkshop@gmail.com
                    </a>
                  </p>
                </div>
                <div className="space-y-3">
                  {!showForm ? (
                    <Button
                      className="w-full bg-brand hover:bg-brand-deep text-white border-0 rounded-lg py-3 font-semibold"
                      onClick={() => {
                        setShowForm(true);
                        // Auto scroll to the registration form
                        setTimeout(() => {
                          const formSection = document.getElementById('registration-form');
                          if (formSection) {
                            formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }
                        }, 100);
                      }}
                      disabled={cart.length === 0}
                    >
                      Registration Form
                    </Button>
                  ) : (
                    <Button
                      className={`w-full border-0 rounded-lg py-3 font-semibold ${
                        !formSubmitted 
                          ? 'bg-slate-500 cursor-not-allowed' 
                          : (parentEmail.trim() && childName.trim())
                            ? 'bg-brand hover:bg-brand-deep'
                            : 'bg-brand hover:bg-brand-deep'
                      } text-white`}
                      onClick={() => {
                        if (parentEmail.trim() && childName.trim()) {
                          proceedToPayment();
                        } else if (formSubmitted) {
                          setShowContactModal(true);
                        }
                      }}
                      disabled={cart.length === 0 || isLoading || !formSubmitted}
                      data-testid="button-checkout"
                    >
                      {isLoading ? (
                        <span className="inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Processing…</span>
                      ) :
                       !formSubmitted ? 'Complete Form First' :
                       !parentEmail.trim() || !childName.trim() ? 'Enter Contact Info' :
                       'Proceed to Checkout'}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="w-full bg-mist border-line text-ink hover:bg-mist-deep rounded-lg py-3"
                    onClick={clearCart}
                  >
                    Clear Cart
                  </Button>
                </div>
              </div>
            </Panel>
          </div>
        </div>}

      </div>

      {/* Mobile Floating Cart Button - Only shows when cart has items */}
      {cartItems.length > 0 && (
        <div className="lg:hidden fixed bottom-20 right-4 z-50">
          <button
            onClick={() => setShowMobileCart(true)}
            className="bg-brand hover:bg-brand-deep text-white rounded-full p-4 flex items-center gap-2 transition-all transform hover:scale-105 opacity-100"
          >
            <ShoppingCart size={20} />
            <span className="font-semibold">{cartItems.length}</span>
            <span className="hidden sm:inline">item{cartItems.length !== 1 ? 's' : ''}</span>
          </button>
        </div>
      )}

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
            className="absolute bottom-0 left-0 right-0 bg-white border-t border-line rounded-t-2xl max-h-[80vh] overflow-y-auto">
            <div className="p-4 border-b border-line flex justify-between items-center sticky top-0 bg-white">
              <h3 className="text-xl font-bold text-ink">Your Cart</h3>
              <button
                onClick={() => setShowMobileCart(false)}
                className="text-ink/75 hover:text-ink"
              >
                <X size={24} />
              </button>
            </div>
            <div className="p-4 space-y-4">
              {/* Cart Items */}
              <div className="space-y-3">
                {cartItems.map(item => (
                  <div key={item.weekId} className="flex justify-between items-start text-sm bg-mist rounded-lg p-3 border border-line">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-ink/85 text-base font-medium">{item.label}</span>
                        {item.location && (
                          <span className="text-sm px-2 py-1 rounded bg-white text-brand-second border border-line">
                            {item.location}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm px-2 py-1 rounded bg-white text-ink/75">
                          {item.paymentType === 'deposit' ? 'Deposit' : 'Full Payment'}
                        </span>
                        <span className="text-ink/85 font-medium">${item.price}</span>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        removeWeekFromCart(item.weekId);
                        if (cartItems.length === 1) setShowMobileCart(false);
                      }}
                      className="ml-3 p-1 text-red-700 hover:bg-red-100 rounded transition-colors"
                      title="Remove from cart"
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>

              <ChildCounter count={childCount} name={childName.trim() || pickedCamper?.name || ''} onChange={changeChildCount} />

              {/* Contact from form - Mobile */}
              {showForm && (
                <div className="border-t border-line pt-4 space-y-4">
                  {!formSubmitted ? (
                    <p className="text-ink/75 text-sm">Complete the form above; your contact info will be filled from the form.</p>
                  ) : parentEmail.trim() && childName.trim() && !showManualEntry ? (
                    <div className="space-y-3">
                      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1">
                        <p className="text-emerald-800 font-medium text-sm">Contact (from form)</p>
                        {parentName && <p className="text-ink/85 text-sm">Parent: {parentName}</p>}
                        <p className="text-ink/85 text-sm">Email: {parentEmail}</p>
                        <p className="text-ink/85 text-sm">Student: {childName}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowManualEntry(true)}
                        className="w-full py-2 px-4 border border-line rounded text-ink/75 hover:bg-mist-deep text-sm transition-colors"
                      >
                        Edit manually
                      </button>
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
                        placeholder="Child's name"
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
              <div className="border-t border-line pt-4">
                {hasDiscount && (
                  <div className="space-y-2 mb-4 text-sm">
                    <div className="flex justify-between text-ink/85">
                      <span>Subtotal:</span>
                      <span>${cartSubtotal.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-800">
                      <span>Discount ({CartManager.getAppliedCodeDisplay()}):</span>
                      <span>-${discountAmount.toFixed(2)}</span>
                    </div>
                  </div>
                )}
                <div className="flex justify-between text-lg font-semibold mb-4">
                  <span className="text-ink">Total:</span>
                  <span className="text-ink">${cartTotal.toFixed(2)}</span>
                </div>
                
                {/* Mobile Checkout Button in Drawer */}
                {showForm && (
                  <Button
                    className={`w-full border-0 rounded-lg py-3 font-semibold text-white ${
                      !formSubmitted || !parentEmail.trim() || !childName.trim()
                        ? 'bg-slate-500 cursor-not-allowed'
                        : 'bg-brand hover:bg-brand-deep'
                    }`}
                    onClick={() => {
                      if (formSubmitted && parentEmail.trim() && childName.trim()) {
                        setShowMobileCart(false);
                        proceedToPayment();
                      } else {
                        toast({
                          title: "Contact info needed",
                          description: "Fill in the contact info fields in the cart to continue.",
                          variant: "destructive",
                        });
                      }
                    }}
                    disabled={!formSubmitted || !parentEmail.trim() || !childName.trim()}
                  >
                    {!formSubmitted ? '⏳ Complete Form First' :
                     !parentEmail.trim() || !childName.trim() ? '⏳ Waiting for form info...' :
                     'Proceed to Checkout'}
                  </Button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Mobile "Proceed to Step 2" Button - Fixed at bottom, only shows when cart has items and form not shown */}
      {cartItems.length > 0 && !showForm && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-line p-4">
          <Button
            className="w-full border-0 rounded-lg py-4 font-semibold text-lg bg-brand hover:bg-brand-deep text-white opacity-100"
            onClick={() => {
              setShowForm(true);
              // Auto scroll to the registration form
              setTimeout(() => {
                const formSection = document.getElementById('registration-form');
                if (formSection) {
                  formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }, 100);
            }}
          >
            Next — Fill out form
          </Button>
        </div>
      )}

      {/* Mobile Checkout Button - Shows when form is shown */}
      {cartItems.length > 0 && showForm && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-line p-4">
          <Button
            className={`w-full border-0 rounded-lg py-4 font-semibold text-lg text-white opacity-100 ${
              formSubmitted && parentEmail.trim() && childName.trim()
                ? 'bg-brand hover:bg-brand-deep'
                : 'bg-brand hover:bg-brand-deep'
            }`}
            onClick={() => {
              if (formSubmitted && parentEmail.trim() && childName.trim()) {
                proceedToPayment();
              } else if (formSubmitted) {
                setShowContactModal(true);
              } else {
                // Not submitted yet — take them straight to the form.
                const formSection = document.getElementById('registration-form');
                if (formSection) {
                  formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }
            }}
            disabled={isLoading}
          >
            {isLoading ? 'Processing...' :
             !formSubmitted ? 'Next — Fill out form' :
             !parentEmail.trim() || !childName.trim() ? 'Enter Contact Info' :
             'Proceed to Checkout'}
          </Button>
        </div>
      )}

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
                    <p className="text-ink/70 text-sm mt-2">{FREE_CHECKOUT ? FREE_CHECKOUT_NOTE : '* 3.6% processing fee added at checkout'}</p>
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
                    {isLoading ? 'Processing...' : isApplyingCode ? 'Applying code...' : `Proceed to Checkout — $${cartTotal.toFixed(2)}`}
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

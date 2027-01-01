import { FREE_CHECKOUT } from "@/lib/season";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  motion,
  AnimatePresence,
  MotionConfig,
  useAnimationControls,
  type Variants,
} from "framer-motion";
import {
  Check,
  CreditCard,
  Mail,
  ArrowRight,
  AlertCircle,
  CalendarDays,
  GraduationCap,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { PageBanner } from "@/components/PageBanner";
import { Panel } from "@/components/ui/panel";
import { BrandButton } from "@/components/ui/brand-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { useToast } from "@/hooks/use-toast";
import { CartManager } from "@/lib/cart";
import { useSession } from "@/lib/session";
import { useZelleOn } from "@/lib/zelle";

type BalanceItem = {
  id: string;
  studentName: string;
  weekId: string;
  weekLabel: string;
  locationName: string;
  fullPriceCents: number;
  depositPaidCents: number;
  balanceDueCents: number;
  discountCode?: string;
  practice?: true;
};

type HistoryItem = {
  id: string;
  studentName: string;
  weekId: string;
  weekLabel: string;
  locationName: string;
  fullPriceCents: number;
  amountPaidCents: number;
  status: "paid_in_full" | "deposit_paid";
  discountCode?: string;
  practice?: true;
};

type BalanceSummary = {
  parentEmail: string;
  studentName: string;
  signedUpAt: string | null;
  source: "stripe" | "sheet" | "mixed" | "none";
  items: BalanceItem[];
  totalDueCents: number;
  hasBalance: boolean;
  history: HistoryItem[];
  totalPaidCents: number;
};

function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatSignupDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

// --- Motion presets -------------------------------------------------------
const spring = { type: "spring" as const, stiffness: 320, damping: 30 };

const listContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.04 } },
};

const rowItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: spring },
};

const cardReveal: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: { ...spring, damping: 26 } },
  exit: { opacity: 0, y: -10, transition: { duration: 0.18 } },
};

export default function PayBalance() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [token, setToken] = useState<string | null>(null);
  const [summary, setSummary] = useState<BalanceSummary | null>(null);
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [noBalanceMsg, setNoBalanceMsg] = useState("");
  const [paidSuccess, setPaidSuccess] = useState(false);
  // Admin bypass: /pay-balance?admin=<KEY> skips email verification.
  const [adminKey, setAdminKey] = useState<string | null>(null);
  const { toast } = useToast();
  const { data: session } = useSession();
  // Not in admin mode: the Zelle page is for the parent.
  const zelle = useZelleOn() && !adminKey;

  // Guards the auto-submit so the same 6 digits aren't re-verified in a loop.
  const autoSubmittedRef = useRef("");
  // Drives the shake animation on the code boxes when verification fails.
  const shakeControls = useAnimationControls();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("paid") === "1") {
      CartManager.clearCart();
      setPaidSuccess(true);
      window.history.replaceState({}, "", "/pay-balance");
      return;
    }
    // Admin bypass mode — no code required. Optionally auto-load an email.
    const admin = params.get("admin");
    if (admin) {
      setAdminKey(admin);
      const emailParam = params.get("email");
      if (emailParam) {
        setEmail(emailParam);
        (async () => {
          try {
            const res = await fetch(
              `/api/balance/admin-summary?key=${encodeURIComponent(admin)}&email=${encodeURIComponent(emailParam)}`,
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Admin lookup failed");
            setToken(data.token);
            setSummary(data.summary as BalanceSummary);
          } catch (err) {
            setLookupError(err instanceof Error ? err.message : "Admin lookup failed");
          }
        })();
      }
      return;
    }
    // Resume a still-valid verified session (e.g. to pay another week after
    // returning from checkout) without asking for a new code.
    const savedToken = sessionStorage.getItem("balanceToken");
    const savedEmail = sessionStorage.getItem("balanceEmail");
    if (savedToken && savedEmail) {
      (async () => {
        try {
          const res = await fetch(
            `/api/balance-summary?token=${encodeURIComponent(savedToken)}`,
          );
          if (!res.ok) throw new Error("expired");
          const data = await res.json();
          setEmail(savedEmail);
          setToken(savedToken);
          setSummary(data as BalanceSummary);
        } catch {
          sessionStorage.removeItem("balanceToken");
          sessionStorage.removeItem("balanceEmail");
        }
      })();
    }
  }, []);

  // Admin bypass — look up any email's balance directly, no code.
  const handleAdminLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLookupError("");
    setNoBalanceMsg("");
    const trimmed = email.trim();
    if (!trimmed) {
      setLookupError("Please enter an email to look up.");
      return;
    }
    setIsSendingCode(true);
    try {
      const res = await fetch(
        `/api/balance/admin-summary?key=${encodeURIComponent(adminKey ?? "")}&email=${encodeURIComponent(trimmed)}`,
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Admin lookup failed");
      setToken(data.token);
      setSummary(data.summary as BalanceSummary);
    } catch (err) {
      setLookupError(
        err instanceof Error ? err.message : "Admin lookup failed.",
      );
    } finally {
      setIsSendingCode(false);
    }
  };

  // Step 1 — email a 6-digit verification code.
  const handleSendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLookupError("");
    setNoBalanceMsg("");
    const trimmed = email.trim();
    if (!trimmed) {
      setLookupError("Please enter your email address.");
      return;
    }
    setIsSendingCode(true);
    try {
      const res = await fetch("/api/balance/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not send code");
      if (data.found === false) {
        setNoBalanceMsg(
          "That email isn't associated with a signup. Please use the same email you signed up with.",
        );
      } else {
        setCode("");
        setCodeError("");
        setStep("code");
      }
    } catch (err) {
      setLookupError(
        err instanceof Error ? err.message : "Something went wrong. Please try again.",
      );
    } finally {
      setIsSendingCode(false);
    }
  };

  const shakeCode = () =>
    shakeControls.start({
      x: [0, -9, 9, -7, 7, -4, 4, 0],
      transition: { duration: 0.42 },
    });

  // Step 2 — verify the code, then reveal the balance.
  const handleVerify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setCodeError("");
    const c = code.trim();
    if (!/^\d{6}$/.test(c)) {
      setCodeError("Enter the 6-digit code from your email.");
      return;
    }
    setIsVerifying(true);
    try {
      const res = await fetch("/api/balance/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: c }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not verify code");
      // Verified, but no real registration is tied to this email — send them
      // back to the email step with a clear message instead of an empty card.
      if (data.found === false || !data.summary) {
        setStep("email");
        setCode("");
        autoSubmittedRef.current = "";
        setNoBalanceMsg(
          "That email isn't associated with a signup. Please use the same email you signed up with.",
        );
        return;
      }
      setToken(data.token);
      setSummary(data.summary as BalanceSummary);
      sessionStorage.setItem("balanceToken", data.token);
      sessionStorage.setItem("balanceEmail", email.trim());
    } catch (err) {
      // Clear the boxes so the next attempt re-triggers auto-submit, and shake.
      setCode("");
      autoSubmittedRef.current = "";
      shakeCode();
      setCodeError(
        err instanceof Error ? err.message : "Could not verify code.",
      );
    } finally {
      setIsVerifying(false);
    }
  };

  // Auto-submit once all six digits are entered (like typical verification UIs).
  useEffect(() => {
    if (step !== "code") return;
    if (/^\d{6}$/.test(code) && code !== autoSubmittedRef.current && !isVerifying) {
      autoSubmittedRef.current = code;
      handleVerify();
    }
    // handleVerify/isVerifying intentionally excluded to avoid resubmit loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, step]);

  // Each week is paid in its own checkout — multi-week parents check out once
  // per week rather than in one lump sum. Authorized by the verification token.
  const handlePay = async (item: BalanceItem, payWith?: "zelle") => {
    if (!token) return;

    setPayingId(item.id);
    try {
      const res = await fetch("/api/balance-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, itemIds: [item.id], payWith }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || "Could not start checkout");
      }
      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No checkout URL received");
      }
    } catch (err) {
      toast({
        title: "Payment Error",
        description:
          err instanceof Error ? err.message : "Failed to start checkout",
        variant: "destructive",
      });
      setPayingId(null);
    }
  };

  if (paidSuccess) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="min-h-screen">
          <div className="max-w-lg mx-auto px-6 py-20 text-center">
            <motion.div initial="hidden" animate="show" variants={cardReveal}>
              <Panel className="p-10">
                <motion.div
                  initial={{ scale: 0, rotate: -12 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}
                  className="w-20 h-20 rounded-full bg-brand-third flex items-center justify-center mx-auto mb-6"
                >
                  <Check className="text-white" size={40} strokeWidth={3} />
                </motion.div>
                <h1 className="text-2xl font-bold text-brand mb-4">
                  Payment received!
                </h1>
                <p className="text-ink/85 mb-6">
                  Your remaining camp balance has been paid. You'll receive a receipt
                  from Stripe shortly — check your spam folder if you don't see it.
                </p>
                <Link href="/">
                  <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }}>
                    <BrandButton>Return to Home</BrandButton>
                  </motion.div>
                </Link>
              </Panel>
            </motion.div>
          </div>
        </div>
      </MotionConfig>
    );
  }

  const signupDate = summary ? formatSignupDate(summary.signedUpAt) : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen">
        <PageBanner title="Pay Remaining Balance">
          <p>
            Enter the same parent/guardian email you used when you paid your
            deposit. We'll show your remaining balance and take you to secure
            checkout.
          </p>
          <p className="mt-3">
            <Link href="/find-signup" className="link-drawn font-bold">Not sure which email you used?</Link>
          </p>
          {session?.configured && (
            <p className="mt-3">
              <Link href={session.user ? "/dashboard" : "/login"} className="link-drawn font-bold">
                {session.user ? "Go to your dashboard" : "Or sign in to see all your registrations"}
              </Link>
            </p>
          )}
        </PageBanner>
        <div className="wrap py-12 lg:py-16">
        <div className="max-w-xl">
          {/* Lookup / verification card (hidden once verified) */}
          {!summary && (
          <motion.div
            layout
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring, damping: 26, delay: 0.08 }}
          >
            <Panel className="p-6 mb-6 overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                {step === "email" ? (
                  <motion.form
                    key="email-step"
                    onSubmit={adminKey ? handleAdminLookup : handleSendCode}
                    className="space-y-4"
                    initial={{ opacity: 0, x: -28 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -28 }}
                    transition={{ ...spring, damping: 30 }}
                  >
                    <div>
                      <Label htmlFor="parent-email" className="text-ink/85 text-sm">
                        Parent / Guardian Email
                      </Label>
                      <div className="relative mt-1.5 group">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink/70 transition-colors group-focus-within:text-brand-second" />
                        <Input
                          id="parent-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="parent@example.com"
                          className="pl-10 bg-white border-line text-ink placeholder:text-ink/60 transition-all focus-visible:ring-2 focus-visible:ring-brand-second/40 focus-visible:border-brand"
                          autoComplete="email"
                        />
                      </div>
                    </div>
                    <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.985 }}>
                      <BrandButton
                        type="submit"
                        className="w-full"
                        disabled={isSendingCode}
                      >
                        {isSendingCode ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : null}
                        {isSendingCode
                          ? adminKey
                            ? "Looking up..."
                            : "Sending code..."
                          : adminKey
                            ? "View balance (admin)"
                            : "Continue"}
                        {!isSendingCode && <ArrowRight className="w-4 h-4 ml-2" />}
                      </BrandButton>
                    </motion.div>
                    <p className="text-ink/70 text-sm text-center">
                      {adminKey
                        ? "Admin mode — verification bypassed. Enter any parent email."
                        : "We'll email a 6-digit code to confirm it's you before showing any balance."}
                    </p>
                  </motion.form>
                ) : (
                  <motion.form
                    key="code-step"
                    onSubmit={handleVerify}
                    className="space-y-5"
                    initial={{ opacity: 0, x: 28 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 28 }}
                    transition={{ ...spring, damping: 30 }}
                  >
                    <div className="flex flex-col items-center text-center">
                      <motion.div
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: "spring", stiffness: 260, damping: 16 }}
                        className="w-12 h-12 rounded-full bg-mist border border-line flex items-center justify-center mb-3"
                      >
                        <Mail className="w-5 h-5 text-brand-second" />
                      </motion.div>
                      <p className="text-ink font-medium text-sm">
                        Enter the 6-digit code
                      </p>
                      <p className="text-ink/70 text-sm mt-0.5">
                        Sent to{" "}
                        <span className="text-ink/85">{email}</span>
                      </p>
                    </div>

                    <motion.div animate={shakeControls} className="flex justify-center">
                      <InputOTP
                        maxLength={6}
                        value={code}
                        onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
                        containerClassName="justify-center"
                        disabled={isVerifying}
                        autoFocus
                      >
                        <InputOTPGroup className="gap-2 sm:gap-2.5">
                          {[0, 1, 2, 3, 4, 5].map((i) => (
                            <InputOTPSlot key={i} index={i} />
                          ))}
                        </InputOTPGroup>
                      </InputOTP>
                    </motion.div>

                    <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.985 }}>
                      <BrandButton
                        type="submit"
                        className="w-full"
                        disabled={isVerifying || code.length < 6}
                      >
                        {isVerifying ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 mr-2" />
                        )}
                        {isVerifying ? "Verifying..." : "Verify & view balance"}
                      </BrandButton>
                    </motion.div>
                    <div className="flex justify-between text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setStep("email");
                          setCode("");
                          autoSubmittedRef.current = "";
                          setCodeError("");
                        }}
                        className="text-ink/70 hover:text-ink/85 underline"
                      >
                        Change email
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendCode()}
                        disabled={isSendingCode}
                        className="text-brand-second hover:underline disabled:opacity-50"
                      >
                        {isSendingCode ? "Resending..." : "Resend code"}
                      </button>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait">
                {lookupError && (
                  <motion.div
                    key="err"
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: "auto", marginTop: 16 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden"
                  >
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex gap-2">
                      <AlertCircle className="w-5 h-5 text-red-700 flex-shrink-0 mt-0.5" />
                      <p className="text-red-700 text-sm">{lookupError}</p>
                    </div>
                  </motion.div>
                )}
                {codeError && (
                  <motion.div
                    key="codeerr"
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: "auto", marginTop: 16 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden"
                  >
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex gap-2">
                      <AlertCircle className="w-5 h-5 text-red-700 flex-shrink-0 mt-0.5" />
                      <p className="text-red-700 text-sm">{codeError}</p>
                    </div>
                  </motion.div>
                )}
                {noBalanceMsg && (
                  <motion.div
                    key="nobal"
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: "auto", marginTop: 16 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden"
                  >
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 flex gap-2">
                      <AlertCircle className="w-5 h-5 text-amber-800 flex-shrink-0 mt-0.5" />
                      <p className="text-amber-800 text-sm">{noBalanceMsg}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Panel>
          </motion.div>
          )}

          {/* Results */}
          <AnimatePresence mode="wait">
            {summary && summary.source !== "none" && (
              <motion.div
                key={summary.parentEmail + summary.hasBalance}
                variants={cardReveal}
                initial="hidden"
                animate="show"
                exit="exit"
              >
                <Panel className="p-6 space-y-5">
                  {/* Registration this balance belongs to */}
                  <div className="flex items-center gap-3 p-3.5 rounded-lg bg-mist border border-line">
                    <div className="w-11 h-11 rounded-full bg-mist border border-line flex items-center justify-center flex-shrink-0">
                      <GraduationCap className="w-5 h-5 text-brand-second" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-ink font-semibold leading-tight truncate">
                        {summary.studentName || "Your registration"}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-ink/70 mt-1">
                        <span className="flex items-center gap-1 min-w-0">
                          <Mail className="w-3 h-3 flex-shrink-0" />
                          <span className="truncate">{summary.parentEmail}</span>
                        </span>
                        {signupDate && (
                          <span className="flex items-center gap-1 whitespace-nowrap">
                            <CalendarDays className="w-3 h-3" />
                            Registered {signupDate}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {summary.hasBalance ? (
                    <>
                      <div>
                        <h2 className="text-lg font-semibold text-ink">
                          Your remaining balance
                        </h2>
                        <p className="text-ink/70 text-sm">
                          You've paid your deposit — here's what's left for each week.
                        </p>
                      </div>

                      {summary.items.length > 1 && (
                        <div className="p-3 rounded-lg bg-mist border border-line text-brand text-sm">
                          You registered for {summary.items.length} weeks — each
                          week is paid separately, so you'll check out once per
                          week below.
                        </div>
                      )}

                      <motion.div
                        className="space-y-3"
                        variants={listContainer}
                        initial="hidden"
                        animate="show"
                      >
                        {summary.items.map((item) => (
                          <motion.div
                            key={item.id}
                            variants={rowItem}
                            className="p-4 rounded-lg bg-mist border border-line"
                          >
                            <div className="flex justify-between items-start gap-3 mb-3">
                              <div>
                                {item.studentName && (
                                  <p className="text-brand-second text-sm font-semibold mb-0.5">
                                    {item.studentName}
                                  </p>
                                )}
                                <p className="text-ink font-medium">
                                  {item.locationName} — {item.weekLabel}
                                </p>
                                <p className="text-ink/70 text-sm mt-1 tabular-nums">
                                  {formatDollars(item.fullPriceCents)} tuition −{" "}
                                  {formatDollars(item.depositPaidCents)} paid
                                </p>
                                {item.discountCode && (
                                  <span className="inline-block mt-1.5 text-sm px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    Discount “{item.discountCode}” applied
                                  </span>
                                )}
                              </div>
                              <p className="text-lg font-bold whitespace-nowrap tabular-nums text-brand">
                                {formatDollars(item.balanceDueCents)}
                              </p>
                            </div>
                            <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.985 }}>
                              <BrandButton
                                className="w-full"
                                onClick={() => handlePay(item)}
                                disabled={payingId !== null}
                              >
                                {payingId === item.id ? (
                                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                ) : (
                                  <CreditCard className="w-4 h-4 mr-2" />
                                )}
                                {payingId === item.id
                                  ? "Redirecting to checkout..."
                                  : FREE_CHECKOUT || item.practice ? "Pay $0 (test)" : `Pay ${formatDollars(item.balanceDueCents)} + fee`}
                              </BrandButton>
                            </motion.div>
                            {zelle && <button type="button" onClick={() => void handlePay(item, "zelle")} disabled={payingId !== null} className="mx-auto block px-4 py-1.5 text-sm text-ink/75 underline">Can't pay by card? Use Zelle</button>}
                          </motion.div>
                        ))}
                      </motion.div>

                      <div className="border-t border-line pt-4 flex justify-between items-center">
                        <span className="text-ink/85 font-medium">
                          Total remaining
                        </span>
                        <span className="text-2xl font-bold text-ink tabular-nums">
                          {formatDollars(summary.totalDueCents)}
                        </span>
                      </div>

                      <p className="text-ink/70 text-sm">
                        A 3.6% card processing fee is added at checkout.{" "}
                        {zelle ? "To pay by check, email" : "To avoid the fee, pay via Zelle or check — email"}{" "}
                        <a
                          href="mailto:theacappellaworkshop@gmail.com"
                          className="text-brand-second underline"
                        >
                          theacappellaworkshop@gmail.com
                        </a>
                        .
                      </p>

                      <p className="flex items-center justify-center gap-1.5 text-ink/70 text-sm">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Secure checkout powered by Stripe
                      </p>
                    </>
                  ) : (
                    /* Found the registration, but nothing is owed. */
                    <>
                      <div className="flex flex-col items-center text-center py-2">
                        <motion.div
                          initial={{ scale: 0, rotate: -10 }}
                          animate={{ scale: 1, rotate: 0 }}
                          transition={{ type: "spring", stiffness: 240, damping: 15, delay: 0.05 }}
                          className="w-16 h-16 rounded-full bg-brand-third flex items-center justify-center mb-4"
                        >
                          <Check className="text-white" size={32} strokeWidth={3} />
                        </motion.div>
                        <h2 className="text-xl font-bold text-ink mb-1">
                          You're all paid up!
                        </h2>
                        <p className="text-ink/70 text-sm">
                          There's no remaining balance on your account. Nothing more to
                          pay.
                        </p>
                      </div>

                      {summary.history.length > 0 && (
                        <div>
                          <h3 className="text-sm font-semibold text-ink/75 uppercase tracking-wide mb-3">
                            Purchase history
                          </h3>
                          <motion.div
                            className="space-y-3"
                            variants={listContainer}
                            initial="hidden"
                            animate="show"
                          >
                            {summary.history.map((h) => (
                              <motion.div
                                key={h.id}
                                variants={rowItem}
                                className="p-4 rounded-lg bg-mist border border-line transition-colors hover:bg-mist-deep"
                              >
                                <div className="flex justify-between items-start gap-3">
                                  <div>
                                    {h.studentName && (
                                      <p className="text-brand-second text-sm font-semibold mb-0.5">
                                        {h.studentName}
                                      </p>
                                    )}
                                    <p className="text-ink font-medium">
                                      {h.locationName} — {h.weekLabel}
                                    </p>
                                    <span
                                      className={`inline-flex items-center gap-1 mt-1.5 text-sm px-2 py-0.5 rounded-full ${
                                        h.status === "paid_in_full"
                                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                          : "bg-amber-50 text-amber-800 border border-amber-300"
                                      }`}
                                    >
                                      {h.status === "paid_in_full" && (
                                        <Check className="w-3 h-3" strokeWidth={3} />
                                      )}
                                      {h.status === "paid_in_full"
                                        ? "Paid in full"
                                        : "Deposit paid"}
                                    </span>
                                    {h.discountCode && (
                                      <span className="inline-block ml-1.5 mt-1.5 text-sm px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        “{h.discountCode}” applied
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-lg font-bold text-brand whitespace-nowrap tabular-nums">
                                    {formatDollars(h.amountPaidCents)}
                                  </p>
                                </div>
                              </motion.div>
                            ))}
                          </motion.div>
                        </div>
                      )}

                      <div className="border-t border-line pt-4 flex justify-between items-center">
                        <span className="text-ink/85 font-medium">Total paid</span>
                        <span className="text-2xl font-bold text-ink tabular-nums">
                          {formatDollars(summary.totalPaidCents)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-sm">
                        <span className="text-ink/75">Balance remaining</span>
                        <span className="text-ink/85 font-semibold tabular-nums">
                          {formatDollars(0)}
                        </span>
                      </div>
                    </>
                  )}
                </Panel>
              </motion.div>
            )}
          </AnimatePresence>

          <p className="text-center text-ink/70 text-sm mt-8">
            Questions? Email{" "}
            <a
              href="mailto:theacappellaworkshop@gmail.com"
              className="text-brand-second underline"
            >
              theacappellaworkshop@gmail.com
            </a>
          </p>
        </div>
        </div>
      </div>
    </MotionConfig>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { FcGoogle } from "react-icons/fc";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { isRegisterPage, peekResumeDetails } from "@/lib/checkout-resume";
import { api, useSession } from "@/lib/session";
import { safeNextPath } from "@shared/safe-redirect";
import photo from "@gallery/home/m4.jpg";

const REDIRECT_ERRORS: Record<string, string> = {
  google: "Google sign-in isn't available right now. Use your email instead.",
  callback: "That sign-in didn't finish. Please try again.",
  "other-google": "That Google account has a different email from your sign-up. Sign in with the email you signed up with.",
};

const RESEND_WAIT_S = 60;

export default function Login() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const next = safeNextPath(params.get("next"));
  const isRegistering = isRegisterPage(next);
  const isCheckout = isRegistering && next.includes("resume=1");

  const [step, setStep] = useState<"email" | "code">("email");
  const [resumeDetails] = useState(() => (isCheckout ? peekResumeDetails() : null));
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("email") || resumeDetails?.parentEmail || "");
  const [code, setCode] = useState("");
  const [error, setError] = useState(REDIRECT_ERRORS[params.get("error") ?? ""] ?? "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const { data: session, isLoading } = useSession();

  // Already logged in: nothing to do here.
  useEffect(() => {
    if (session?.user) window.location.replace(next);
    // Only on the first answer; finishing a form navigates by itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // The boxes are disabled while checking, which drops focus; put it back to retype.
  useEffect(() => {
    if (error && !busy) codeInput.current?.focus();
  }, [error, busy]);

  const go = (to: typeof step) => {
    setStep(to);
    setError("");
    setNotice("");
    setCode("");
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setCode("");
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    await api("POST", "/api/auth/code", { email });
    setWait(RESEND_WAIT_S);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await sendCode();
      go("code");
    });
  };

  const submitCode = (value: string) =>
    run(async () => {
      await api("POST", "/api/auth/verify", { email, code: value });
      window.location.assign(next);
    });

  const resend = () =>
    run(async () => {
      await sendCode();
      setNotice("If you don't see a new code in a minute, check your spam folder.");
    });

  const unavailable = !isLoading && !session?.configured;

  return (
    <div className="grid auth-page lg:grid-cols-2">
      <div className="photo hidden lg:block">
        <img src={photo} alt="Campers at The A Cappella Workshop" className="absolute inset-0" />
      </div>

      <div className="auth-pane flex justify-center px-6 sm:items-center lg:px-14">
        <div className={`auth-fit w-full max-w-md ${step === "email" && !unavailable ? "auth-entry" : ""}`}>
          <div className="auth-top">
            <h1 className="display auth-title text-brand">{step === "code" ? "Check your email" : isRegistering ? "Sign in to register" : "Sign in"}</h1>

            {session?.preview && (
              <p className="mt-5 border-l-4 border-brand-second py-1 pl-4">
                <strong>Preview on this computer.</strong> No emails are sent. Use any email, and <strong>123456</strong> as the code.
              </p>
            )}

            {!unavailable && (
              <>
                {isRegistering && !isCheckout && step === "email" && (
                  <p className="auth-intro">You need an account to sign up for camp. It's also where you'll pay any balance and fill in the camp forms.</p>
                )}
                {isCheckout && step === "email" && (
                  <p className="auth-intro">
                    Your registration details are saved. Next is payment. Your account is where you'll pay the balance and fill in camp forms.
                  </p>
                )}

                {step === "email" && session?.google && (
                  <>
                    <a
                      href={`/auth/google?next=${encodeURIComponent(next)}`}
                      className="auth-google flex w-full items-center justify-center gap-3 rounded-lg border-2 border-line bg-white px-4 text-lg font-bold transition-colors hover:border-brand"
                    >
                      <FcGoogle size={24} aria-hidden /> Continue with Google
                    </a>
                    <p className="auth-or flex items-center gap-4 text-ink/75 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
                      or use your email
                    </p>
                  </>
                )}
              </>
            )}
          </div>

          <div className="auth-main">
            {unavailable ? (
              <p className="mt-5 text-lg">
                Parent accounts aren't available right now. To pay a balance, use the{" "}
                <a href="/pay-balance" className="link-drawn font-bold text-brand">balance page</a>.
              </p>
            ) : (
              <>
                {step === "code" ? (
                  <div className="mt-5 space-y-6">
                    <p className="text-lg">
                      {notice || <>We sent a 6-digit code to <strong className="break-words">{email}</strong>.</>}
                    </p>
                    <InputOTP
                      ref={codeInput}
                      maxLength={6}
                      value={code}
                      onChange={setCode}
                      onComplete={submitCode}
                      disabled={busy}
                      autoFocus
                      aria-label="6-digit code"
                    >
                      <InputOTPGroup className="gap-2">
                        {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}
                      </InputOTPGroup>
                    </InputOTP>
                    <FormError>{error}</FormError>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 font-bold text-brand">
                      <button type="button" onClick={resend} disabled={busy || wait > 0} className="py-2 disabled:text-ink/75">
                        {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
                      </button>
                      <button type="button" onClick={() => go("email")} className="py-2">
                        Use a different email
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={submit} className="auth-form">
                    <Field
                      label="Email" type="email" name="email" inputMode="email" autoCapitalize="none"
                      autoComplete="email" value={email} onChange={setEmail} required
                    />
                    <FormError>{error}</FormError>
                    <BrandButton type="submit" className="w-full" disabled={busy}>{busy ? "One moment…" : "Email me a code"}</BrandButton>
                  </form>
                )}
                {step === "email" && (
                  <div className="auth-switch text-center text-base">
                    <p>If you don't have an account, this will create one.<br />No password needed.</p>
                    <p className="mt-5 border-t border-line pt-5">
                      Signed up before? Use the same email.{" "}
                      <Link href="/find-signup" className="inline-block font-bold text-brand underline">Forgot which one?</Link>
                    </p>
                    <p className="mt-3 text-sm text-ink/75">
                      By continuing, you agree to our <Link href="/terms" className="underline">Terms</Link> and <Link href="/privacy" className="underline">Privacy Policy</Link>.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

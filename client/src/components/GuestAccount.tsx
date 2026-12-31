import { useEffect, useRef, useState } from "react";
import { FcGoogle } from "react-icons/fc";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { guestEmail } from "@/lib/checkout-resume";
import { api, ApiError } from "@/lib/session";

type Step = "email" | "code" | "account";

const RESEND_WAIT_S = 60;
const SENT_KEY = "guest-code-sent";

/**
 * Shown to guests once they've paid. The code proves the email they paid with
 * is theirs and opens the account holding their registration. New accounts are
 * then asked how they'd like to sign in next time.
 */
export function GuestAccount({ accountPath, google, preview, confirmedEmail }: {
  accountPath: string; google: boolean; preview?: boolean;
  /** Already signed in with this email by code, and coming back to finish. */
  confirmedEmail?: string;
}) {
  const [paidWith] = useState(() => confirmedEmail ?? guestEmail());
  const [email, setEmail] = useState(paidWith);
  const [step, setStep] = useState<Step>(confirmedEmail ? "account" : paidWith ? "code" : "email");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // The boxes are disabled while checking, which drops focus; put it back to retype.
  useEffect(() => {
    if (error && !busy) codeInput.current?.focus();
  }, [error, busy]);

  useEffect(() => {
    if (step === "account") heading.current?.focus();
  }, [step]);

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

  const sendCode = () =>
    run(async () => {
      await api("POST", "/api/auth/code", { email });
      setWait(RESEND_WAIT_S);
      setStep("code");
    });

  // Send the first code without being asked, but not again on a refresh.
  useEffect(() => {
    if (confirmedEmail || !paidWith || sessionStorage.getItem(SENT_KEY) === paidWith) return;
    sessionStorage.setItem(SENT_KEY, paidWith);
    void sendCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openAccount = () => window.location.assign(accountPath);

  const checkCode = (value: string) =>
    run(async () => {
      const { needsSetup } = await api("POST", "/api/auth/verify", { purpose: "login", email, code: value });
      sessionStorage.removeItem(SENT_KEY);
      if (needsSetup) setStep("account");
      else openAccount();
    });

  const savePassword = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      try {
        await api("POST", "/api/auth/password", { password });
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "CODE_NEEDED") throw err;
        // Confirmed too long ago, so someone else could be at this computer.
        await api("POST", "/api/auth/code", { email });
        setWait(RESEND_WAIT_S);
        setStep("code");
        return;
      }
      openAccount();
    });
  };

  return (
    <section className="mt-10 max-w-xl rounded-xl bg-mist p-4 min-[360px]:p-6 sm:p-8">
      {step === "account" ? (
        <>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-black text-brand outline-none">Finish your account</h2>
          <p className="mt-2 text-lg">
            Your email is confirmed. To open your account, choose how you'll sign in as <strong className="break-words">{email}</strong>.
          </p>
          {google && (
            <>
              <a
                href={`/auth/google?next=${encodeURIComponent(accountPath)}`}
                className="mt-6 flex min-h-[3.25rem] w-full items-center justify-center gap-3 rounded-lg border-2 border-line bg-white px-4 text-lg font-bold transition-colors hover:border-brand"
              >
                <FcGoogle size={24} aria-hidden /> Continue with Google
              </a>
              <p className="mt-5 flex items-center gap-4 text-ink/75 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
                or make a password
              </p>
            </>
          )}
          <form onSubmit={savePassword} className="mt-5 space-y-5">
            <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
            <Field
              label="Password" type="password" name="password" autoComplete="new-password" hint="At least 8 characters"
              value={password} onChange={setPassword} required minLength={8} maxLength={72}
            />
            <FormError>{error}</FormError>
            <BrandButton type="submit" className="w-full" disabled={busy}>{busy ? "One moment…" : "Create account"}</BrandButton>
          </form>
        </>
      ) : (
        <>
          <h2 className="text-2xl font-black text-brand">Next: camp forms</h2>
          {step === "email" ? (
            <form onSubmit={(e) => { e.preventDefault(); void sendCode(); }} className="mt-2 space-y-5">
              <p className="text-lg">Enter the email you just paid with and we'll send a 6-digit code to open your account.</p>
              <Field
                label="Email" type="email" name="email" inputMode="email" autoCapitalize="none" autoComplete="email"
                value={email} onChange={setEmail} required
              />
              <FormError>{error}</FormError>
              <BrandButton type="submit" disabled={busy}>{busy ? "One moment…" : "Send code"}</BrandButton>
            </form>
          ) : (
            <div className="mt-2 space-y-5">
              <p className="text-lg">
                Enter the 6-digit code we emailed to <strong className="break-words">{email}</strong>. {confirmedEmail ? "Then choose your password again." : "Then you'll finish your account, where the forms are."}
              </p>
              {preview && <p><strong>Preview on this computer.</strong> No emails are sent. Use <strong>123456</strong>.</p>}
              <InputOTP
                ref={codeInput} maxLength={6} value={code} onChange={setCode} onComplete={checkCode}
                disabled={busy} aria-label="6-digit code"
              >
                <InputOTPGroup className="gap-1 sm:gap-2">
                  {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} className="w-9 min-[360px]:w-10 sm:w-12" />)}
                </InputOTPGroup>
              </InputOTP>
              <FormError>{error}</FormError>
              <button type="button" onClick={() => void sendCode()} disabled={busy || wait > 0} className="py-2 font-bold text-brand disabled:text-ink/75">
                {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
              </button>
              {paidWith ? (
                <p>
                  Wrong email? Write to{" "}
                  <a href="mailto:theacappellaworkshop@gmail.com" className="link-drawn break-words font-bold text-brand">theacappellaworkshop@gmail.com</a>{" "}
                  and we'll fix it.
                </p>
              ) : (
                <button type="button" onClick={() => { setStep("email"); setError(""); setCode(""); }} className="block py-2 font-bold text-brand">Use a different email</button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

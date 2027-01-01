import { useEffect, useRef, useState } from "react";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api } from "@/lib/session";

type Step = "email" | "code";

const RESEND_WAIT_S = 60;

/**
 * For families who paid without an account, from when that was possible. The
 * code proves the email they paid with is theirs and opens the account holding
 * their registration.
 */
export function GuestAccount({ accountPath, preview }: { accountPath: string; preview?: boolean }) {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<Step>("email");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // The boxes are disabled while checking, which drops focus; put it back to retype.
  useEffect(() => {
    if (error && !busy) codeInput.current?.focus();
  }, [error, busy]);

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

  const checkCode = (value: string) =>
    run(async () => {
      await api("POST", "/api/auth/verify", { email, code: value });
      window.location.assign(accountPath);
    });

  return (
    <section className="mt-10 max-w-xl rounded-xl bg-mist p-4 min-[360px]:p-6 sm:p-8">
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
            Enter the 6-digit code we emailed to <strong className="break-words">{email}</strong>.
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
          <button type="button" onClick={() => { setStep("email"); setError(""); setCode(""); }} className="block py-2 font-bold text-brand">Use a different email</button>
        </div>
      )}
    </section>
  );
}

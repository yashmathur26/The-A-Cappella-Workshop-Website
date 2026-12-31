import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { FcGoogle } from "react-icons/fc";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { allowsGuest, continueAsGuest, guestEmail, peekResumeDetails } from "@/lib/checkout-resume";
import { api, ApiError, useSession } from "@/lib/session";
import { safeNextPath } from "@shared/safe-redirect";
import photo from "@gallery/home/m4.jpg";

type Mode = "login" | "signup" | "verify" | "code" | "enter-code" | "forgot" | "reset-code" | "new-password";

const REDIRECT_ERRORS: Record<string, string> = {
  google: "Google sign-in isn't available right now. Use your email instead.",
  callback: "That sign-in didn't finish. Please try again.",
  "other-google": "That Google account has a different email from your sign-up. Sign in with the email you signed up with.",
};

const RESEND_WAIT_S = 60;

export default function Login() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const next = safeNextPath(params.get("next"));
  const isRegistering = allowsGuest(next);
  const isCheckout = isRegistering && next.includes("resume=1");

  const [mode, setMode] = useState<Mode>(() => {
    const wanted = params.get("mode");
    if (wanted === "new-password" || wanted === "signup" || wanted === "code" || wanted === "forgot") return wanted;
    return "login";
  });
  const [name, setName] = useState("");
  const [guestDetails] = useState(() => (isCheckout ? peekResumeDetails() : null));
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("email") || guestDetails?.parentEmail || guestEmail());
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState(REDIRECT_ERRORS[params.get("error") ?? ""] ?? "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const { data: session, isLoading } = useSession();

  // Already logged in: nothing to do here.
  useEffect(() => {
    if (!session?.user) return;
    // Changing the password from the dashboard starts here while logged in.
    if (mode === "forgot") setEmail(session.user.email);
    else if (mode !== "new-password") window.location.replace(next);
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

  const go = (to: Mode) => {
    setMode(to);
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

  const finish = () => window.location.assign(next);

  const signUp = async () => {
    await api("POST", "/api/auth/signup", { email, password, name: name || undefined });
    setWait(RESEND_WAIT_S);
  };

  const sendReset = async () => {
    const { message } = await api("POST", "/api/auth/forgot", { email });
    setWait(RESEND_WAIT_S);
    return message as string;
  };

  const sendLoginCode = async () => {
    await api("POST", "/api/auth/code", { email });
    setWait(RESEND_WAIT_S);
  };

  const submitCode = (value: string) =>
    run(async () => {
      if (mode === "verify") {
        await api("POST", "/api/auth/verify", { purpose: "signup", email, code: value, password });
        finish();
      } else if (mode === "enter-code") {
        await api("POST", "/api/auth/verify", { purpose: "login", email, code: value });
        finish();
      } else {
        await api("POST", "/api/auth/verify", { purpose: "recovery", email, code: value });
        setPassword("");
        go("new-password");
      }
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === "login") {
        try {
          await api("POST", "/api/auth/login", { email, password });
          finish();
        } catch (err) {
          if (!(err instanceof ApiError) || err.code !== "EMAIL_NOT_CONFIRMED") throw err;
          setWait(RESEND_WAIT_S);
          go("verify");
        }
      } else if (mode === "signup") {
        await signUp();
        go("verify");
      } else if (mode === "code") {
        await sendLoginCode();
        go("enter-code");
      } else if (mode === "forgot") {
        const message = await sendReset();
        go("reset-code");
        setNotice(message);
      } else if (mode === "new-password") {
        await api("POST", "/api/auth/password", { password });
        finish();
      }
    });
  };

  const resend = () =>
    run(async () => {
      if (mode === "verify") await signUp();
      else if (mode === "enter-code") await sendLoginCode();
      else await sendReset();
      setNotice("If you don't see a new code in a minute, check your spam folder.");
    });

  const heading: Record<Mode, string> = {
    login: isRegistering ? "Sign in to register" : "Sign in",
    signup: "Create your account",
    verify: "Check your email",
    code: "Sign in with a code",
    "enter-code": "Check your email",
    forgot: "Reset your password",
    "reset-code": "Check your email",
    "new-password": "Choose a new password",
  };

  const isEntry = mode === "login" || mode === "signup";
  const isCode = mode === "verify" || mode === "enter-code" || mode === "reset-code";
  const startOver: Partial<Record<Mode, Mode>> = { verify: "signup", "enter-code": "code", "reset-code": "forgot" };

  const guest = isRegistering && (
    <div className="mt-8 border-t border-line pt-7">
      <button type="button" onClick={() => continueAsGuest(next)} className="btn btn-line w-full">Continue as guest</button>
      <p className="mt-3 text-base">
        Pay first. Then we'll email you a code to finish your account and fill in the camp forms.
      </p>
    </div>
  );
  const unavailable = !isLoading && !session?.configured;

  return (
    <div className="grid lg:min-h-[calc(100vh-80px)] lg:grid-cols-2">
      <div className="photo hidden lg:block">
        <img src={photo} alt="Campers at The A Cappella Workshop" className="absolute inset-0" />
      </div>

      <div className="flex justify-center px-6 py-10 sm:py-16 lg:items-center lg:px-14">
        <div className="w-full max-w-md">
          <h1 className="display text-4xl text-brand">{heading[mode]}</h1>

          {session?.preview && (
            <p className="mt-5 border-l-4 border-brand-second py-1 pl-4">
              <strong>Preview on this computer.</strong> No emails are sent. Use any email, and <strong>123456</strong> as the code.
            </p>
          )}

          {unavailable ? (
            <>
            <p className="mt-5 text-lg">
              Parent accounts aren't available right now. To pay a balance, use the{" "}
              <a href="/pay-balance" className="link-drawn font-bold text-brand">balance page</a>.
            </p>
            {guest}
            </>
          ) : (
            <>
              {isCheckout && isEntry && (
                <p className="mt-4 text-lg">
                  Your registration details are saved. Next is payment. Your account is where you'll pay the balance and fill in camp forms.
                </p>
              )}

              {isEntry && session?.google && (
                <>
                  <a
                    href={`/auth/google?next=${encodeURIComponent(next)}`}
                    className="mt-7 flex min-h-[3.25rem] w-full items-center justify-center gap-3 rounded-lg border-2 border-line bg-white px-4 text-lg font-bold transition-colors hover:border-brand"
                  >
                    <FcGoogle size={24} aria-hidden /> Continue with Google
                  </a>
                  <p className="mt-6 flex items-center gap-4 text-ink/75 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
                    or use your email
                  </p>
                </>
              )}

              {isCode ? (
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
                      {wait > 0
                        ? `Send again in ${wait}s`
                        : mode === "verify" ? "Resend verification email" : "Send a new code"}
                    </button>
                    <button type="button" onClick={() => go(startOver[mode]!)} className="py-2">
                      Use a different email
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={submit} className="mt-6 space-y-5">
                  {mode === "code" && <p className="text-lg">Enter your email and we'll send you a 6-digit code. No password needed, even if you've never made an account.</p>}
                  {mode === "forgot" && <p className="text-lg">Enter your account email and we'll send you a 6-digit code.</p>}
                  {mode === "signup" && (
                    <Field label="Your name" name="name" autoComplete="name" value={name} onChange={setName} required maxLength={120} />
                  )}
                  {mode !== "new-password" && (
                    <Field
                      label="Email" type="email" name="email" inputMode="email" autoCapitalize="none"
                      autoComplete="username" value={email} onChange={setEmail} required
                      hint={mode === "signup" && !isCheckout ? "Already registered a camper? Use the email you paid with." : undefined}
                    />
                  )}
                  {mode !== "forgot" && mode !== "code" && (
                    <Field
                      label={mode === "new-password" ? "New password" : "Password"}
                      type="password" name="password" value={password} onChange={setPassword} required
                      minLength={mode === "login" ? undefined : 8}
                      maxLength={mode === "login" ? undefined : 72}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      hint={mode === "login" ? undefined : "At least 8 characters"}
                    />
                  )}
                  <FormError>{error}</FormError>
                  <BrandButton type="submit" className="w-full" disabled={busy}>
                    {busy ? "One moment…" : { login: "Sign in", signup: "Create account", code: "Send code", forgot: "Send code", "new-password": "Save password" }[mode]}
                  </BrandButton>
                </form>
              )}

              {isEntry && (
                <div className="mt-6 flex flex-wrap gap-x-6 gap-y-1 font-bold text-brand">
                  <button type="button" className="py-2" onClick={() => go(mode === "login" ? "signup" : "login")}>
                    {mode === "login" ? "Create an account" : "I already have an account"}
                  </button>
                  {mode === "login" && (
                    <>
                      <button type="button" className="py-2" onClick={() => go("code")}>Email me a code instead</button>
                      <button type="button" className="py-2" onClick={() => go("forgot")}>Forgot password</button>
                    </>
                  )}
                </div>
              )}
              {(isEntry || mode === "code" || mode === "forgot") && !isRegistering && (
                <Link href="/find-signup" className="mt-2 inline-block py-2 font-bold text-brand">Not sure which email you used?</Link>
              )}
              {isEntry && guest}
              {(mode === "forgot" || mode === "code") && !session?.user && (
                <button type="button" className="mt-6 py-2 font-bold text-brand" onClick={() => go("login")}>Back to sign in</button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

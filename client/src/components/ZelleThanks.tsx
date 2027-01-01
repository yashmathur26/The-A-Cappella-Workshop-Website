import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Loader2 } from "lucide-react";
import { readChildCount } from "@/components/ChildPicker";
import { nextButton } from "@/components/NextBar";
import { AnimatedCheck } from "@/components/ui/animated-check";
import { BrandButton } from "@/components/ui/brand-button";
import { FormError } from "@/components/ui/field";
import { WEEKS_ANNOUNCED } from "@/lib/season";
import { ApiError, useSession } from "@/lib/session";
import { useZelleOrders } from "@/lib/zelle";

const ACCOUNT = "/dashboard?view=parent";
const NEXT_STUDENT = "/camp-registration?child=new";
const CAMP_EMAIL = "theacappellaworkshop@gmail.com";
const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

/** Recording a payment takes about 25 seconds. */
const RECORDING_MS = 30_000;

/** Whole seconds until then, or null without a time to count to. */
function useSecondsLeft(until: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? null : Math.max(0, Math.ceil((until - now) / 1000));
}
const seconds = (n: number) => `${n} second${n === 1 ? "" : "s"}`;

/** The thank-you page after Zelle. It never says "paid" before the bank does, and changes by itself when that happens. */
export function ZelleThanks({ id }: { id: string }) {
  const { data: session } = useSession();
  const { data, dataUpdatedAt, error, isLoading, refetch } = useZelleOrders(id);
  const order = data?.[0];
  const signedOut = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (signedOut) window.location.replace(`/login?next=${encodeURIComponent(`/success?zelle=${id}`)}`);
  }, [signedOut, id]);
  const [count] = useState(readChildCount);
  const adding = Boolean(order?.arrived && !order.paid);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!adding) return;
    const timer = setTimeout(() => setSlow(true), 90_000);
    return () => clearTimeout(timer);
  }, [adding]);

  // Each answer says how long is left. Small differences are only the connection, so the count doesn't jump.
  const checkAt = useRef<number | null>(null);
  const next = order && !order.arrived && order.nextCheckMs !== undefined ? dataUpdatedAt + order.nextCheckMs : null;
  if (next === null || checkAt.current === null || Math.abs(next - checkAt.current) > 2_500) checkAt.current = next;
  const checkIn = useSecondsLeft(checkAt.current);
  const [readyAt, setReadyAt] = useState<number | null>(null);
  useEffect(() => setReadyAt(adding ? Date.now() + RECORDING_MS : null), [adding]);
  const readyIn = useSecondsLeft(readyAt);

  if (isLoading || signedOut) return <p role="status" className="wrap min-h-[70vh] py-16 text-lg">Loading…</p>;
  if (!order) {
    return (
      <div className="wrap min-h-[70vh] space-y-5 py-16">
        <FormError>{error?.message ?? "We couldn't find that payment. It may belong to a different account."}</FormError>
        <BrandButton onClick={() => void refetch()}>Try again</BrandButton>
      </div>
    );
  }

  const another = WEEKS_ANNOUNCED && !order.balance && count.done > 0 && count.done < count.total;
  const weeks = order.weeks.map((w) => `${w.label}${w.full ? "" : " (deposit)"}`).join(" and ");
  // The forms open once the payment is recorded, up to half a minute after it arrives.
  const forms = order.paid && Boolean(session?.user);
  const formsSoon = adding && !slow && Boolean(session?.user);
  return (
    <div className="wrap min-h-[70vh] pb-10 pt-5 text-center lg:pt-7">
      <div className="mx-auto max-w-3xl">
        <div className="flex justify-center text-brand-third"><AnimatedCheck size={56} /></div>
        <h1 className="display rise mt-3 text-[2rem] text-brand sm:text-4xl lg:text-5xl">{order.balance ? "Thank you!" : "Thank you for signing up!"}</h1>
        <p className="rise mx-auto mt-3 max-w-xl break-words text-lg">{order.childName}, {weeks}</p>

        <div role="status" className="mx-auto mt-6 max-w-xl rounded-xl bg-mist px-5 py-5">
          {order.arrived ? (
            <>
              <p className="text-xl font-black text-brand">We got your {dollars(order.cents)} payment!</p>
              <p className="mt-1">{order.paid ? <>You're all set. We also sent an email to <strong className="break-words">{order.email}</strong>. If you don't see it, check your spam folder.</> : slow ? "Adding it to your account is taking longer than usual. You don't have to wait here. We'll email you when it's done." : "We're adding it to your account now."}</p>
            </>
          ) : (
            <>
              <p className="flex items-center justify-center gap-2.5 text-xl font-black text-brand"><Loader2 size={22} className="shrink-0 animate-spin motion-reduce:hidden" aria-hidden /> Checking for your {dollars(order.cents)} payment</p>
              <p className="mt-1">This usually takes a minute or two. You don't have to wait here. We'll email <strong className="break-words">{order.email}</strong> when it arrives.</p>
              {checkIn !== null && <p aria-hidden className="mt-3 font-bold tabular-nums text-brand">{checkIn > 0 ? `Checking again within ${seconds(checkIn)}` : "Checking now…"}</p>}
            </>
          )}
        </div>

        {(another || forms || formsSoon) && (
          <section aria-labelledby="next-step" className="mt-6 rounded-xl bg-brand p-5 text-white sm:p-8">
            <h2 id="next-step" className="text-2xl font-black">{another ? `Next: sign up student ${count.done + 1} of ${count.total}` : "Next: fill out the camp forms"}</h2>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-center">
              {another && <Link href={NEXT_STUDENT} className={nextButton}>Sign up student {count.done + 1} <ArrowRight className="h-6 w-6 shrink-0" strokeWidth={3} aria-hidden /></Link>}
              {forms && <Link href={`${ACCOUNT}&forms=1`} className={another ? "btn btn-line-white min-h-14 flex-1 !px-4 !py-3 !text-lg" : `${nextButton} sm:max-w-md`}>Fill out forms {!another && <ArrowRight className="h-6 w-6 shrink-0" strokeWidth={3} aria-hidden />}</Link>}
              {formsSoon && <p role="status" className="flex min-h-14 flex-1 items-center justify-center gap-2.5 text-lg font-bold"><Loader2 size={22} className="shrink-0 animate-spin motion-reduce:hidden" aria-hidden /> <span>Getting your forms ready…{Boolean(readyIn) && <span aria-hidden className="block font-normal tabular-nums">About {seconds(readyIn!)}</span>}</span></p>}
            </div>
          </section>
        )}

        {!order.arrived && <p className="mt-6 text-ink/75">Haven't sent it yet? <Link href={`/pay-zelle?id=${id}`} className="font-bold text-brand underline">See how to pay</Link></p>}
        <nav aria-label="More options" className="mt-6 flex flex-wrap justify-center gap-x-8 border-t border-line pt-3 font-bold text-brand">
          <Link href={session?.user ? ACCOUNT : "/pay-balance"} className="py-2">{session?.user ? "Go to my account" : "See my balance"}</Link>
          {WEEKS_ANNOUNCED && !another && session?.user && <Link href={NEXT_STUDENT} className="py-2">Register another student</Link>}
          <a href={`mailto:${CAMP_EMAIL}?subject=${encodeURIComponent(`Zelle payment ${order.code}`)}`} className="py-2">Email us</a>
        </nav>
      </div>
    </div>
  );
}

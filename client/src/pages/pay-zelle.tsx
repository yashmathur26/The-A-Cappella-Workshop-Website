import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Check, Copy } from "lucide-react";
import { AnimatedCheck } from "@/components/ui/animated-check";
import { BrandButton } from "@/components/ui/brand-button";
import { FormError } from "@/components/ui/field";
import { WEEKS_ANNOUNCED } from "@/lib/season";
import { ApiError, useSession } from "@/lib/session";
import { useZelleOrders } from "@/lib/zelle";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const CAMP_EMAIL = "theacappellaworkshop@gmail.com";

/** One thing to put into the bank's app, with a button that copies it. */
function CopyRow({ step, label, value, copy = value, after, note, big = false }: { step: number; label: string; value: string; copy?: string; /** Copied too, but shown lighter. */ after?: string; note?: string; big?: boolean }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setState(""), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 border-b border-line py-4 sm:gap-x-5 sm:gap-y-0 sm:py-5">
      <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-brand font-black text-white sm:row-span-2">{step}</span>
      <h2 className="text-base text-ink/75">{label}</h2>
      {/* Under the label and button on a phone, so a long email fits on one line. */}
      <div className="order-1 col-span-3 min-w-0 sm:order-none sm:col-span-1 sm:col-start-2 sm:row-start-2">
        <p className={`select-all font-black text-brand [overflow-wrap:anywhere] ${big ? "text-2xl tracking-wide sm:text-3xl" : value.length > 16 ? "text-[0.9375rem] min-[360px]:text-lg sm:text-2xl" : "text-xl sm:text-2xl"}`}>{value}{after && <span className="font-normal tracking-normal"> {after}</span>}</p>
        {note && <p className="mt-0.5 text-base text-ink/75">{note}</p>}
      </div>
      <button
        type="button" aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => void navigator.clipboard.writeText([copy, after].filter(Boolean).join(" ")).then(() => setState("copied"), () => setState("failed"))}
        className="btn btn-line min-w-[5.5rem] sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:min-w-[6.75rem] !px-3 !py-3"
      >
        {state === "copied" ? <><Check size={18} strokeWidth={3} aria-hidden /> Copied</> : <><Copy size={18} aria-hidden className="hidden sm:block" /> Copy</>}
      </button>
      <span role="status" className="sr-only">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy. Select it and copy it yourself." : ""}</span>
    </li>
  );
}

export default function PayZelle() {
  const [id] = useState(() => new URLSearchParams(window.location.search).get("id") ?? "");
  const { data: session } = useSession();
  const { data, error, isLoading, refetch } = useZelleOrders(id, Boolean(id));
  const order = data?.[0];
  const signedOut = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (signedOut) window.location.replace(`/login?next=${encodeURIComponent(`/pay-zelle?id=${id}`)}`);
  }, [signedOut, id]);

  if (id && (isLoading || signedOut)) return <p role="status" className="wrap min-h-[70vh] py-16 text-lg">Loading…</p>;
  if (error) return <div className="wrap min-h-[70vh] space-y-5 py-16"><FormError>{error.message}</FormError><BrandButton onClick={() => void refetch()}>Try again</BrandButton></div>;
  if (!order) {
    return (
      <div className="wrap min-h-[70vh] py-12 lg:py-16">
        <h1 className="display text-3xl text-brand sm:text-4xl">We couldn't find that payment</h1>
        <p className="mt-4 max-w-xl text-lg">It may belong to a different account. Sign in with the email you registered with, or write to <a href={`mailto:${CAMP_EMAIL}`} className="link-drawn break-words font-bold text-brand">{CAMP_EMAIL}</a>.</p>
        <Link href="/dashboard?view=parent" className="btn mt-8">Go to my account</Link>
      </div>
    );
  }

  const account = session?.user ? "/dashboard?view=parent" : "/pay-balance";
  const weeks = order.weeks.map((w) => `${w.label}${w.full ? "" : " (deposit)"}`).join(" and ");

  if (order.paid) {
    return (
      <div className="wrap min-h-[70vh] py-12 text-center lg:py-16">
        <div className="flex justify-center text-brand-third"><AnimatedCheck size={64} /></div>
        <h1 className="display rise mt-4 text-3xl text-brand sm:text-5xl">We got your payment!</h1>
        <p className="rise mx-auto mt-4 max-w-xl text-lg">{dollars(order.cents)} for {order.childName}, {weeks}. Thank you!</p>
        <Link href={session?.user ? "/dashboard?view=parent&forms=1" : account} className="btn mt-8">{session?.user ? "Next: fill out forms" : "See my balance"}</Link>
      </div>
    );
  }

  return (
    <div className="wrap min-h-[70vh] pb-16 pt-6 lg:pt-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="display rise text-3xl text-brand sm:text-4xl">Pay with Zelle</h1>
        <p className="rise mt-2 text-lg">{order.childName}, {weeks}{order.promo && `, with code ${order.promo}`}. No card fee.</p>
        {order.practice && <p className="mt-4 rounded-lg bg-mist px-5 py-3"><strong>Testing:</strong> send just $1 to try this out.</p>}

        <p className="mt-6 text-lg font-bold">Open Zelle in your bank's app, then copy these in:</p>
        <ol className="mt-3 border-t border-line">
          <CopyRow step={1} label="Send to" value={order.to.address} note={order.to.name && `It should show up as ${order.to.name}`} />
          <CopyRow step={2} label="Amount" value={dollars(order.cents)} copy={(order.cents / 100).toFixed(2)} note="Please send exactly this much, in one payment" />
          <CopyRow step={3} label="Message, memo or note" value={order.code} after={order.noteName} note={`Paste this into the box your bank calls Message, Memo or Note.${/^\d+ /.test(order.code) ? " Keep the number, since another student has the same name." : ""}`} big />
        </ol>

        <div className="mt-6 rounded-lg bg-mist px-5 py-4" role="status">
          <p className="text-lg font-black text-brand">Waiting for your payment</p>
          <p className="mt-1">It usually shows up here a few minutes after you send it, and we'll email you. You can close this page and find it again in your account.</p>
        </div>
        <p className="mt-5 text-ink/75">Sent it a while ago and nothing changed? Write to <a href={`mailto:${CAMP_EMAIL}?subject=${encodeURIComponent(`Zelle payment ${order.code}`)}`} className="link-drawn break-words font-bold text-brand">{CAMP_EMAIL}</a>.</p>
        <nav aria-label="More options" className="mt-5 flex flex-wrap gap-x-8 border-t border-line pt-3 font-bold text-brand">
          <Link href={account} className="py-2">{session?.user ? "Go to my account" : "Back to my balance"}</Link>
          {WEEKS_ANNOUNCED && session?.user && <Link href="/camp-registration?child=new" className="py-2">Register another student</Link>}
        </nav>
      </div>
    </div>
  );
}

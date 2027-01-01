import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, X } from "lucide-react";
import { GoogleFormFields } from "@/components/GoogleFormFields";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { queryClient } from "@/lib/queryClient";
import { api, ApiError, logOut, useSession } from "@/lib/session";
import { CartManager } from "@/lib/cart";
import { PayChoice, type PayWith } from "@/components/PayChoice";
import { useZelleOn, useZelleOrders } from "@/lib/zelle";
import { glideTo } from "@/lib/glide";
import { FREE_CHECKOUT_NOTE, isFreeWeek, WEEKS_ANNOUNCED, WEEKS_COMING_SOON } from "@/lib/season";
import type { ZelleOrder } from "@shared/admin";
import { studentNameField, type FormAnswers, type FormView } from "@shared/google-form";
import { FORM_TITLES, formsLeft, isFormDone, isOptional, type DashboardCamper, type DashboardData, type DashboardEnrollment, type FormName } from "@shared/parent-forms";

const KEY = ["/api/parent/dashboard"];

const dollars = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const amountDue = (c: DashboardCamper) => c.enrollments.reduce((sum, e) => sum + e.balanceDueCents, 0);
const currentWeeks = (c: DashboardCamper) => c.enrollments.filter((e) => !e.isPast || e.balanceDueCents > 0);

/** One line that says what a camper still needs, so nothing hides behind a tab. */
function summary(c: DashboardCamper, names: FormName[]) {
  const due = amountDue(c);
  const left = formsLeft(c, names).length;
  const todo = [due > 0 && `${dollars(due)} due`, left > 0 && `${plural(left, "form")} left`].filter(Boolean);
  if (todo.length) return todo.join(", ");
  return currentWeeks(c).length ? "All set for camp" : WEEKS_ANNOUNCED ? "No upcoming weeks" : WEEKS_COMING_SOON;
}

function Tick({ done }: { done: boolean }) {
  return (
    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${done ? "border-brand-third bg-brand-third text-white" : "border-ink/40 group-hover:border-brand"}`} aria-hidden>
      {done && <Check size={18} strokeWidth={3.5} />}
    </span>
  );
}

function Week({ week }: { week: DashboardEnrollment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paid = week.balanceDueCents === 0;

  const zelle = useZelleOn();
  const [choosing, setChoosing] = useState(false);
  const [payWith, setPayWith] = useState<PayWith>("card");
  const choice = useRef<HTMLDivElement>(null);
  const byZelle = Boolean(zelle) && payWith === "zelle";
  const free = isFreeWeek(week.weekId);

  // The button they pressed is gone, so move on to the choice that took its place.
  useEffect(() => {
    if (choosing) choice.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  }, [choosing]);

  const pay = async () => {
    setBusy(true);
    setError("");
    try {
      const { url } = await api("POST", "/api/balance-checkout", { itemIds: [week.balanceItemId], payWith: byZelle ? "zelle" : undefined });
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open checkout. Please try again.");
      setBusy(false);
    }
  };

  return (
    <li className={`border-b border-line ${paid ? "py-5" : "py-7"}`}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-5">
        <Tick done={paid} />
        <div className="min-w-0 flex-1">
          <h3 className="text-xl font-bold">{week.weekLabel}</h3>
          <p className="text-base text-ink/75">{week.locationName}{!paid && week.paidCents > 0 && `, ${dollars(week.paidCents)} deposit paid`}</p>
        </div>
        {paid ? (
          <p className="font-bold text-brand-third">Paid in full</p>
        ) : (
          <div className="w-full sm:w-72">
            {zelle && choosing ? (
              <div ref={choice} className="space-y-3">
                <PayChoice value={payWith} onChange={setPayWith} />
                <button type="button" onClick={() => void pay()} disabled={busy} className="btn w-full">
                  {busy ? "One moment…" : byZelle ? "Pay with Zelle" : "Proceed to Checkout"}
                </button>
                <p className="text-center text-sm text-ink/75">
                  {byZelle ? (free ? "Testing: you'll send just $1." : `You'll send ${dollars(week.balanceDueCents)}.`) : free ? FREE_CHECKOUT_NOTE : `${dollars(week.balanceDueCents)} + 3.6% card fee`}
                </p>
              </div>
            ) : (
              <>
                <button type="button" onClick={() => (zelle ? setChoosing(true) : void pay())} disabled={busy} className="btn w-full">
                  {busy ? "Opening checkout…" : `Pay ${dollars(week.balanceDueCents)} balance`}
                </button>
                {!zelle && <p className="mt-2 text-center text-sm text-ink/75">{free ? FREE_CHECKOUT_NOTE : "A 3.6% card fee is added at checkout."}</p>}
              </>
            )}
          </div>
        )}
      </div>
      {error && <div className="mt-4"><FormError>{error}</FormError></div>}
    </li>
  );
}

/** A Zelle payment they still have to send. The X takes it off this page, with an Undo until they leave. */
function ZelleNotice({ order }: { order: ZelleOrder }) {
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const what = `${dollars(order.cents)} for ${order.childName}, ${order.weeks.map((w) => w.label).join(" and ")}`;
  const hide = async (on: boolean) => {
    setBusy(true);
    setError("");
    try {
      await api("POST", `/api/parent/zelle/${order.id}/hide`, { hide: on });
      setHidden(on);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 rounded-lg bg-mist py-4 pl-5 pr-3">
      <div className="flex items-start gap-x-3 sm:items-center">
        {hidden ? (
          <p role="status" className="flex-1 py-2 text-ink/75">Removed: {what}.</p>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="min-w-0 break-words text-lg"><strong className="text-brand">Waiting for your Zelle payment.</strong> {what}</p>
            <Link href={`/pay-zelle?id=${order.id}`} className="btn !px-5 !py-3">How to pay</Link>
          </div>
        )}
        <button
          type="button" disabled={busy} onClick={() => void hide(!hidden)} aria-label={hidden ? `Undo removing ${what}` : `Remove ${what}`}
          className="grid h-11 min-w-[2.75rem] shrink-0 place-items-center rounded-lg font-bold text-brand transition-colors hover:bg-white disabled:opacity-50"
        >
          {hidden ? <span className="px-2 underline">Undo</span> : <X size={22} aria-hidden />}
        </button>
      </div>
      {error && <div className="mt-3"><FormError>{error}</FormError></div>}
    </div>
  );
}

/** One of camp's Google Forms, with whatever it asks today. */
function CampForm({ form, camper, open, onSaved }: { form: FormName; open: boolean; camper: DashboardCamper; onSaved: (patch: Partial<DashboardCamper>) => void }) {
  const url = `/api/forms/${form}?season=${camper.formsSeason}`;
  const { data: view, isError, refetch } = useQuery<FormView>({ queryKey: [url], queryFn: () => api("GET", url), retry: 1, staleTime: 5 * 60_000 });
  const health = form === "health";
  if (!health && camper.questionnaireDone) return <p className="whitespace-pre-line pb-8 pt-2">{view?.closing || "All done. Thank you!"}</p>;
  // The health form is saved here first, so it only has to be one we can show.
  if (view ? !(health ? view.drawable : view.supported) : isError) {
    return (
      <div className="space-y-4 pb-8 pt-2">
        <FormError>This form couldn't be loaded.</FormError>
        <BrandButton onClick={() => void refetch()}>Try again</BrandButton>
      </div>
    );
  }
  if (!view) return <p role="status" className="pb-8 pt-2">Loading…</p>;

  const name = studentNameField(view);
  const theirName: FormAnswers = name ? { [name.id]: { values: [camper.name] } } : {};
  const saved: FormAnswers = Object.fromEntries((camper.health?.answers ?? []).map((a) => [a.id, { values: a.values, other: a.other }]));
  return (
    <div className="max-w-xl space-y-8 pb-10 pt-2">
      {view.description && <p className="whitespace-pre-line text-lg">{view.description}</p>}
      <GoogleFormFields
        bar={open && !(health && camper.health)}
        view={view} busyLabel={health ? "Saving…" : "Sending…"}
        initial={health ? saved : theirName} known={health ? theirName : undefined}
        submitLabel={!health ? "Submit questionnaire" : camper.health ? "Save changes" : "Submit health form"}
        onSubmit={async (answers) => {
          if (!health) {
            await api("POST", `/api/parent/campers/${camper.id}/questionnaire`, { answers });
            return onSaved({ questionnaireDone: true });
          }
          try {
            const done = await api("PUT", `/api/parent/campers/${camper.id}/health`, { answers, version: view.version });
            onSaved({ health: done.health });
          } catch (err) {
            // Show the new questions; what they've typed stays.
            if (err instanceof ApiError && err.code === "FORM_CHANGED") await refetch();
            throw err;
          }
        }}
      />
    </div>
  );
}

function Forms({ camper, names, goToForms }: { camper: DashboardCamper; names: FormName[]; goToForms: boolean }) {
  const [open, setOpen] = useState<FormName | null>(() => (goToForms ? formsLeft(camper, names)[0] ?? null : null));
  const section = useRef<HTMLElement>(null);
  // From "Fill out forms" on the thank-you page.
  useEffect(() => {
    if (!goToForms) return;
    const timer = window.setTimeout(() => glideTo(section.current), 350);
    return () => window.clearTimeout(timer);
    // Only on arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rows = useRef<Partial<Record<FormName, HTMLButtonElement | null>>>({});
  const left = formsLeft(camper, names);
  const done = names.filter((n) => isFormDone(camper, n)).length;

  // Finishing one form opens the next unfinished one.
  const onSaved = (form: FormName, patch: Partial<DashboardCamper>) => {
    const next = left.includes(form) ? left.find((n) => n !== form) ?? null : null;
    queryClient.setQueryData<DashboardData>(KEY, (old) => old && {
      ...old,
      campers: old.campers.map((c) => (c.id === camper.id ? { ...c, ...patch } : c)),
    });
    setOpen(next);
    const row = rows.current[next ?? form];
    row?.focus({ preventScroll: true });
    // Wait for the panels to finish folding before measuring.
    window.setTimeout(() => row && glideTo(row, "center"), 520);
  };

  return (
    <section ref={section} className="scroll-mt-28" aria-labelledby={`forms-${camper.id}`}>
      <h2 id={`forms-${camper.id}`} className="sr-only">Camp forms</h2>
      <p aria-live="polite" className="sr-only">{done} of {names.length} completed</p>
      <ul>
        {names.map((form) => {
          const complete = isFormDone(camper, form);
          const isOpen = open === form;
          const panel = `form-${form}-${camper.id}`;
          return (
            <li key={form} className="border-b border-line">
              <button
                ref={(el) => { rows.current[form] = el; }}
                type="button" aria-expanded={isOpen} aria-controls={panel}
                onClick={() => setOpen(isOpen ? null : form)}
                className="group flex w-full items-center gap-5 py-5 text-left"
              >
                <Tick done={complete} />
                <span className="flex-1 sm:flex sm:items-center sm:justify-between sm:gap-6">
                  <span className="block">
                    <span className="block text-xl font-bold transition-colors group-hover:text-brand">{FORM_TITLES[form]}</span>
                    <span className="block text-base text-ink/75">{form === "health" ? "For a parent or guardian" : `For ${camper.name.split(" ")[0]} to fill out`}</span>
                  </span>
                  <span className={`block font-bold ${complete ? "text-brand-third" : isOptional(form) ? "text-ink/75" : "text-brand"}`}>{complete ? "Completed" : isOptional(form) ? "Optional" : "Fill out"}</span>
                </span>
                <ChevronDown size={24} aria-hidden className={`shrink-0 text-brand transition-transform duration-300 ${isOpen ? "rotate-180" : ""}`} />
              </button>
              <div id={panel} className="fold" data-open={isOpen}>
                <div className="px-1 sm:pl-[3.25rem]">
                  <CampForm form={form} open={isOpen} camper={camper} onSaved={(patch) => onSaved(form, patch)} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CamperView({ camper, names, goToForms }: { camper: DashboardCamper; names: FormName[]; goToForms: boolean }) {
  const weeks = currentWeeks(camper);
  const past = camper.enrollments.filter((e) => e.isPast && e.balanceDueCents === 0);
  const hasForms = camper.formsSeason !== null && names.length > 0;

  return (
    <>
      {weeks.length > 0 && (
        <>
          <section aria-label="Weeks and payments" className="pt-2">
            <ul>{weeks.map((w) => <Week key={w.id} week={w} />)}</ul>
          </section>
          {hasForms && <Forms camper={camper} names={names} goToForms={goToForms} />}
        </>
      )}
      {weeks.length === 0 && WEEKS_ANNOUNCED && <Link href={`/camp-registration?child=${camper.id}`} className="btn">Register {camper.name.split(" ")[0]} for camp</Link>}
      {past.length > 0 && (
        <Disclosure title="Past weeks" className={weeks.length > 0 || WEEKS_ANNOUNCED ? "mt-7" : ""} startOpen={weeks.length === 0}>
          <ul className="space-y-2 pb-6">
            {past.map((w) => (
              <li key={w.id} className="flex flex-wrap justify-between gap-x-6">
                <span>{w.weekLabel}, {w.locationName}</span>
                <span className="tabular-nums">{dollars(w.paidCents)} paid</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </>
  );
}

function Disclosure({ title, className = "", startOpen = false, children }: { title: string; className?: string; startOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const id = `more-${title.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <section className={`border-t border-line ${className}`}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center justify-between gap-4 text-left text-lg font-bold text-brand">
          {title}
          <ChevronDown size={22} aria-hidden className={`shrink-0 transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
        </button>
      </h2>
      <div id={id} className="fold -mx-1" data-open={open}><div className="px-1">{children}</div></div>
    </section>
  );
}

/** One line of account settings: what it is, how it's set, and what you can do about it. */
function Setting({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-x-8 gap-y-1 border-t border-line py-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h3 className="text-lg font-bold">{title}</h3>
        <div className="break-words text-ink/75">{children}</div>
      </div>
      {action && <div className="shrink-0 font-bold text-brand">{action}</div>}
    </div>
  );
}

const CAMP_EMAIL = "theacappellaworkshop@gmail.com";

function AccountSection({ parent, google }: { parent: DashboardData["parent"]; google: boolean }) {
  const [name, setName] = useState(parent.name);
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState(false);
  const [reminderError, setReminderError] = useState("");
  const update = (patch: Partial<DashboardData["parent"]>) =>
    queryClient.setQueryData<DashboardData>(KEY, (old) => old && { ...old, parent: { ...old.parent, ...patch } });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    setError("");
    try {
      update(await api("PUT", "/api/parent/profile", { name }));
      setState("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
      setState("idle");
    }
  };

  const setReminders = async (on: boolean) => {
    setSwitching(true);
    setReminderError("");
    try {
      update(await api("PUT", "/api/parent/reminders", { on }));
    } catch (err) {
      setReminderError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    } finally {
      setSwitching(false);
    }
  };

  const deleteMail = `mailto:${CAMP_EMAIL}?subject=${encodeURIComponent("Delete my account")}&body=${encodeURIComponent(`Please delete my account: ${parent.email}`)}`;

  return (
    <Disclosure title="Account settings">
      <div className="max-w-2xl pb-6">
        <form onSubmit={save} className="pb-6 pt-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1"><Field label="Your name" value={name} onChange={(v) => { setName(v); setState("idle"); }} autoComplete="name" maxLength={120} /></div>
            <BrandButton type="submit" disabled={state === "busy"} className="w-full sm:w-auto">{state === "busy" ? "Saving…" : "Save name"}</BrandButton>
          </div>
          <p role="status" className={state === "saved" ? "mt-2 font-bold text-brand-third" : ""}>{state === "saved" && "Saved"}</p>
          {error && <div className="mt-3"><FormError>{error}</FormError></div>}
        </form>

        <Setting title="Email" action={<a href={`mailto:${CAMP_EMAIL}?subject=${encodeURIComponent("Change my account email")}`} className="inline-block py-2">Ask us to change it</a>}>
          {parent.email}
        </Setting>
        {(google || parent.google) && (
          <Setting title="Google" action={!parent.google && <a href={`/auth/google?next=${encodeURIComponent("/dashboard?view=parent")}`} className="inline-block py-2">Connect Google</a>}>
            {parent.google ? "Connected. You can sign in with Google." : `Sign in with one click, using the Google account for ${parent.email}.`}
          </Setting>
        )}
        <div className="border-t border-line py-5">
          <label className="flex cursor-pointer items-start justify-between gap-8">
            <span>
              <span className="block text-lg font-bold">Reminder emails</span>
              <span className="block text-ink/75">Email me when camp forms or a payment are still due.</span>
            </span>
            <input
              type="checkbox" checked={parent.reminders} disabled={switching} onChange={(e) => void setReminders(e.target.checked)}
              className="mt-1 h-6 w-6 shrink-0 accent-[rgb(var(--brand))]"
            />
          </label>
          {reminderError && <div className="mt-3"><FormError>{reminderError}</FormError></div>}
        </div>
        <Setting title="Signed-in devices" action={<button type="button" onClick={() => void logOut(true)} className="py-2">Sign out on all devices</button>}>
          Use this if you signed in on a shared computer.
        </Setting>
        <Setting title="Delete account" action={<a href={deleteMail} className="inline-block py-2">Ask us to delete it</a>}>
          This doesn't cancel a camp week or refund a payment.
        </Setting>
      </div>
    </Disclosure>
  );
}

export default function Dashboard() {
  const { data: session } = useSession();
  const { data, error, isLoading, refetch } = useQuery<DashboardData>({ queryKey: KEY, queryFn: () => api("GET", KEY[0]) });
  const [justPaid] = useState(() => new URLSearchParams(window.location.search).get("paid") === "1");

  // Nothing stays in the cart once something has been paid for.
  useEffect(() => { if (justPaid) CartManager.clearCart(); }, [justPaid]);

  // Admins land on the admin page unless they asked to see their own campers.
  const [parentView] = useState(() => /[?&](view|paid|cancelled)=/.test(window.location.search));
  const toAdmin = Boolean(session?.user?.isAdmin) && !parentView;
  useEffect(() => { if (toAdmin) window.location.replace("/admin"); }, [toAdmin]);

  const [wantsForms] = useState(() => new URLSearchParams(window.location.search).has("forms"));
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.search) window.history.replaceState({}, "", "/dashboard");
  }, []);

  // The session can end while the page is open, or the page can be reached
  // by an in-app link that the server never saw.
  const signedOut = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (signedOut) window.location.replace("/login?next=/dashboard");
  }, [signedOut]);
  const campers = data?.campers ?? [];
  const names = data?.formNames ?? [];
  const { data: zelleOrders } = useZelleOrders(undefined, Boolean(data));
  const camper = campers.find((c) => c.id === picked) ?? (wantsForms ? campers.find((c) => formsLeft(c, names).length) : undefined) ?? campers[0];

  return (
    <div className="wrap min-h-[70vh] pb-16 pt-6 lg:pt-8">
      <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-1">
        <h1 className="display text-3xl text-brand sm:text-4xl">My account</h1>
        <div className="flex flex-wrap gap-x-6 font-bold text-brand">
          {camper && WEEKS_ANNOUNCED && currentWeeks(camper).length > 0 && <Link href={`/camp-registration?child=${camper.id}`} className="py-2">Add a week for {camper.name.split(" ")[0]}</Link>}
          {camper && WEEKS_ANNOUNCED && <Link href="/camp-registration?child=new" className="py-2">Register another student</Link>}
          {session?.user?.isAdmin && <Link href="/admin" className="py-2">Admin</Link>}
          <button type="button" onClick={() => void logOut()} className="py-2">Sign out</button>
        </div>
      </div>

      {justPaid && (
        <p role="status" className="mt-6 rounded-lg bg-brand-third px-5 py-4 text-lg text-white">
          <strong>Payment received.</strong> Stripe will email your receipt.
        </p>
      )}
      {zelleOrders?.map((o) => (
        <ZelleNotice key={o.id} order={o} />
      ))}
      {data?.stale && (
        <p role="status" className="mt-6 rounded-lg bg-mist px-5 py-4 text-lg">
          We couldn't check for new payments just now, so these amounts may be out of date.
        </p>
      )}
      {session?.preview && <p className="mt-6 rounded-lg bg-mist px-5 py-4">Preview with sample data. Nothing here is charged, emailed or sent to Google.</p>}

      {(isLoading || signedOut) && <p role="status" className="py-16 text-lg">Loading your campers…</p>}

      {error && !signedOut && (
        <div className="space-y-5 py-16">
          <FormError>{error.message}</FormError>
          <BrandButton onClick={() => void refetch()}>Try again</BrandButton>
        </div>
      )}

      {data && !camper && (
        <div className="max-w-2xl py-12 lg:py-16">
          <h2 className="text-2xl font-black text-brand">No campers yet</h2>
          <p className="mt-5 text-lg">
            {WEEKS_ANNOUNCED ? "Once you've paid a deposit, your camper will appear here." : `${WEEKS_COMING_SOON}. Once you've registered, your camper will appear here.`}
          </p>
          {WEEKS_ANNOUNCED && <Link href="/camp-registration" className="btn mt-6">Register now</Link>}
        </div>
      )}

      {camper && (
        <>
          {campers.length === 1 ? (
            <div className="border-b border-line pb-4 pt-6">
              <h2 className="break-words text-2xl font-black text-brand">{camper.name}</h2>
              <p>{summary(camper, names)}</p>
            </div>
          ) : (
            <div role="group" aria-label="Your campers" className="grid grid-cols-2 pt-5 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
              {campers.map((c) => {
                const on = c.id === camper.id;
                return (
                  <button
                    key={c.id} type="button" aria-pressed={on} onClick={() => setPicked(c.id)}
                    className={`group min-w-0 border-b-4 py-3 pr-4 text-left transition-colors ${on ? "border-brand" : "border-line hover:border-brand/40"}`}
                  >
                    <span className={`block break-words text-xl leading-tight transition-colors ${on ? "font-black text-brand" : "font-bold text-ink/75 group-hover:text-brand"}`}>{c.name}</span>
                    <span className="mt-1 block text-base leading-snug text-ink/75">{summary(c, names)}</span>
                  </button>
                );
              })}
            </div>
          )}
          <CamperView key={camper.id} camper={camper} names={names} goToForms={wantsForms && !picked} />
        </>
      )}

      {data && (
        <div className={camper && camper.enrollments.some((e) => e.isPast && e.balanceDueCents === 0) ? "" : "mt-8"}>
          <AccountSection parent={data.parent} google={Boolean(session?.google)} />
          <p className="border-t border-line pt-4">
            Missing something? You may have paid with a different email. <Link href="/find-signup" className="link-drawn font-bold text-brand">Find my sign-up</Link>, or write to{" "}
            <a href="mailto:theacappellaworkshop@gmail.com" className="link-drawn break-words font-bold text-brand">theacappellaworkshop@gmail.com</a>.
          </p>
        </div>
      )}
      </div>
    </div>
  );
}

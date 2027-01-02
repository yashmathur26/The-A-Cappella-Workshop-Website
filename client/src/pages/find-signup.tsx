import { properName } from "@shared/names";
import { useState } from "react";
import { Link } from "wouter";
import { BrandButton } from "@/components/ui/brand-button";
import { Field, FormError } from "@/components/ui/field";
import { api } from "@/lib/session";

const CAMP_EMAIL = "theacappellaworkshop@gmail.com";

/** For parents who don't remember which email they signed up with. */
export default function FindSignup() {
  const [childName, setChildName] = useState("");
  const [parentName, setParentName] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("POST", "/api/find-signup", { childName, parentName });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap min-h-[70vh] py-12 lg:py-20">
      <div className="max-w-xl">
        <h1 className="display text-4xl text-brand sm:text-5xl">Find my sign-up</h1>
        {sent ? (
          <div role="status" className="mt-6 space-y-4 text-lg">
            <p>If we found a sign-up for <strong className="break-words">{properName(childName)}</strong>, we've emailed the address on it. The email has a link to your account.</p>
            <p><strong>Check every inbox you use, and the spam folders.</strong> It's from The A Cappella Workshop.</p>
            <p>
              Nothing after 10 minutes, or can't open that inbox any more? Write to{" "}
              <a href={`mailto:${CAMP_EMAIL}`} className="link-drawn break-words font-bold text-brand">{CAMP_EMAIL}</a>{" "}
              with the student's name and camp week.
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-1 pt-2 font-bold text-brand">
              <button type="button" onClick={() => setSent(false)} className="py-2">Try again</button>
              <Link href="/login" className="py-2">Sign in</Link>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-5">
            <p className="text-lg">Not sure which email you used? Enter both names and we'll email the address on the sign-up. Small spelling mistakes are fine.</p>
            <Field label="Student's full name" name="childName" autoComplete="off" value={childName} onChange={setChildName} required maxLength={100} />
            <Field label="Parent's full name" name="parentName" autoComplete="name" value={parentName} onChange={setParentName} required maxLength={100} hint="The parent who signed them up" />
            <FormError>{error}</FormError>
            <BrandButton type="submit" disabled={busy}>{busy ? "One moment…" : "Email me"}</BrandButton>
          </form>
        )}
      </div>
    </div>
  );
}

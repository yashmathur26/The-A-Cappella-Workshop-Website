import { useEffect } from "react";
import { GuestAccount } from "@/components/GuestAccount";
import { logOut, useSession } from "@/lib/session";

/** Where someone lands if they confirmed their email but left before choosing a password or Google. */
export default function FinishAccount() {
  const { data: session, isLoading } = useSession();
  const user = session?.user;
  const elsewhere = isLoading ? null : !user ? "/login" : !user.needsSetup ? "/dashboard" : null;
  useEffect(() => { if (elsewhere) window.location.replace(elsewhere); }, [elsewhere]);

  return (
    <div className="wrap min-h-[70vh] py-10 lg:py-16">
      {user?.needsSetup && (
        <>
          <h1 className="display text-4xl text-brand sm:text-5xl">One more step</h1>
          <p className="mt-4 max-w-xl text-lg">Your camp forms and payments open once this is done.</p>
          <GuestAccount accountPath="/dashboard?view=parent" google={Boolean(session?.google)} preview={session?.preview} confirmedEmail={user.email} />
          <button type="button" onClick={() => void logOut()} className="mt-5 py-2 font-bold text-brand">Sign out</button>
        </>
      )}
    </div>
  );
}

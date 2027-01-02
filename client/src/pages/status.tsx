import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { readChildCount, saveChildCount } from '@/components/ChildPicker';
import { nextButton } from '@/components/NextBar';
import { GuestAccount } from '@/components/GuestAccount';
import { AnimatedCheck } from '@/components/ui/animated-check';
import { CART_KEY, CartManager } from '@/lib/cart';
import { forgetCardForm } from '@/lib/saved-forms';
import { WEEKS_ANNOUNCED } from '@/lib/season';
import { useSession } from '@/lib/session';

// view=parent, so an admin who signs up a child isn't sent to the admin page.
const ACCOUNT = '/dashboard?view=parent';
/** Opens the first unfinished form. */
const FORMS = `${ACCOUNT}&forms=1`;
const NEXT_CHILD = '/camp-registration?child=new';

export default function Status() {
  const [location] = useLocation();
  const [isSuccess, setIsSuccess] = useState(false);
  const { data: session } = useSession();
  // How many children they said in the cart. Only a cart that was just paid for
  // counts, so reloading this page doesn't skip a child.
  const [count] = useState(() => {
    const { total, done } = readChildCount();
    return { total, done: done + (CartManager.getCartCount() ? 1 : 0) };
  });
  const another = WEEKS_ANNOUNCED && count.done > 0 && count.done < count.total;
  // Stays on while a guest finishes their account, although the code signs them in partway.
  const [asGuest, setAsGuest] = useState(false);
  if (session?.configured && !session.user && !asGuest) setAsGuest(true);
  const hasAccount = Boolean(session?.user) && !asGuest;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Success when Stripe redirects with ok=1, or when session_id is present (legacy/redirect)
    const success = params.get('ok') === '1' || !!params.get('session_id');
    setIsSuccess(success);
    
    // Clear cart on successful payment
    if (success) {
      if (CartManager.getCartCount()) saveChildCount(count);
      CartManager.clearCart();
      forgetCardForm();
      // The next child's form is a new one.
      localStorage.removeItem('registration-session-id');
      console.log('🛒 Cart cleared after successful payment');
      
      // Force navigation to update cart count immediately
      window.dispatchEvent(new Event('cartUpdated'));
      // Also trigger storage event for cross-tab compatibility
      window.dispatchEvent(new StorageEvent('storage', {
        key: CART_KEY,
        newValue: null,
        oldValue: localStorage.getItem(CART_KEY)
      }));
    }
  }, [location]);

  return (
    <div className="wrap min-h-[70vh] pb-10 pt-5 text-center lg:pt-7">
      {isSuccess ? (
        <div className="mx-auto max-w-3xl">
          <div className="flex justify-center text-brand-third">
            <AnimatedCheck size={56} />
          </div>
          <h1 className="display rise mt-3 text-[2rem] text-brand sm:text-4xl lg:text-5xl">Thank you for signing up!</h1>
          <p className="rise mx-auto mt-3 max-w-xl text-lg">Your registration has been successfully completed and your payment has been processed.</p>

          {asGuest && <div className="text-left"><GuestAccount accountPath={FORMS} preview={session?.preview} /></div>}

          {(another || hasAccount) && (
            <section aria-labelledby="next-step" className="rise mt-6 rounded-xl bg-brand p-5 text-white sm:p-8" style={{ ['--d' as string]: 2 }}>
              <h2 id="next-step" className="text-2xl font-black">{another ? `Next: sign up student ${count.done + 1} of ${count.total}` : 'Next: fill out the camp forms'}</h2>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-center">
                {another && <Link href={NEXT_CHILD} className={nextButton}>Sign up student {count.done + 1} <ArrowRight className="h-6 w-6 shrink-0" strokeWidth={3} aria-hidden /></Link>}
                {hasAccount && <Link href={FORMS} data-testid="button-fill-forms" className={another ? 'btn btn-line-white min-h-14 flex-1 !px-4 !py-3 !text-lg' : `${nextButton} sm:max-w-md`}>Fill out forms {!another && <ArrowRight className="h-6 w-6 shrink-0" strokeWidth={3} aria-hidden />}</Link>}
              </div>
            </section>
          )}

          <div className="mt-7 grid gap-5 text-left text-base sm:grid-cols-2 sm:gap-10">
            <div>
              <h2 className="text-lg font-black text-brand">Payment Receipt</h2>
              <p className="mt-1">
                You'll receive a payment receipt from Stripe in your email shortly.
                <strong> Check your spam folder</strong> if you don't see it in your inbox.
              </p>
            </div>
            <div>
              <h2 className="text-lg font-black text-brand">What's Next?</h2>
              <p className="mt-1">
                {session?.configured
                  ? "Fill in the camp forms in your account. We'll send you more camp information closer to your session date."
                  : "We'll send you additional forms and camp information closer to your session date."}{' '}
                Keep an eye on your email for important updates and preparation materials.
              </p>
            </div>
          </div>

          <nav aria-label="More options" className="mt-6 flex flex-wrap justify-center gap-x-8 border-t border-line pt-3 font-bold text-brand">
            {hasAccount && <Link href={ACCOUNT} className="py-2">Go to my account</Link>}
            {WEEKS_ANNOUNCED && !another && <Link href={NEXT_CHILD} className="py-2">Register another student</Link>}
            <Link href="/" className="py-2">Return to Home</Link>
          </nav>
        </div>
      ) : (
        <div className="mx-auto max-w-2xl">
          <h1 className="display rise text-4xl text-brand lg:text-6xl">Payment Cancelled</h1>
          <p className="rise mt-5 text-xl">
            Your payment was cancelled. No charges have been made to your account.
          </p>
          <Link href="/camp-registration" className="btn mt-10">Try Again</Link>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ANY_TIME, readChildCount, saveChildCount } from '@/components/ChildPicker';
import { GuestAccount } from '@/components/GuestAccount';
import { AnimatedCheck } from '@/components/ui/animated-check';
import { CartManager } from '@/lib/cart';
import { WEEKS_ANNOUNCED } from '@/lib/season';
import { useSession } from '@/lib/session';

// view=parent, so an admin who signs up a child isn't sent to the admin page.
const ACCOUNT = '/dashboard?view=parent';
const NEXT_CHILD = '/camp-registration?child=new';

export default function Status() {
  const [location, navigate] = useLocation();
  const [isSuccess, setIsSuccess] = useState(false);
  const { data: session } = useSession();
  const [stay, setStay] = useState(false);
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
  const next = another ? NEXT_CHILD : ACCOUNT;
  const movingOn = isSuccess && Boolean(session?.user) && !asGuest && !stay;

  // Long enough to read the page. Replaces it, so Back doesn't return here and move on again.
  useEffect(() => {
    if (!movingOn) return;
    const timer = setTimeout(() => navigate(next, { replace: true }), 8000);
    return () => clearTimeout(timer);
  }, [movingOn, navigate, next]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Success when Stripe redirects with ok=1, or when session_id is present (legacy/redirect)
    const success = params.get('ok') === '1' || !!params.get('session_id');
    setIsSuccess(success);
    
    // Clear cart on successful payment
    if (success) {
      if (CartManager.getCartCount()) saveChildCount(count);
      CartManager.clearCart();
      // The next child's form is a new one.
      localStorage.removeItem('registration-session-id');
      console.log('🛒 Cart cleared after successful payment');
      
      // Force navigation to update cart count immediately
      window.dispatchEvent(new Event('cartUpdated'));
      // Also trigger storage event for cross-tab compatibility
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'acappella-cart',
        newValue: null,
        oldValue: localStorage.getItem('acappella-cart')
      }));
    }
  }, [location]);

  return (
    <div className="wrap min-h-[70vh] py-16 lg:py-24">
      {isSuccess ? (
        <div className="max-w-3xl">
          <div className="text-brand-third">
            <AnimatedCheck size={72} />
          </div>
          <h1 className="display rise mt-6 text-4xl text-brand lg:text-6xl">Thank you for signing up!</h1>
          <p className="rise mt-5 text-xl">Your registration has been successfully completed and your payment has been processed.</p>

          {asGuest && <GuestAccount accountPath={ACCOUNT} google={Boolean(session?.google)} preview={session?.preview} />}

          <div className="mt-10 grid gap-8 border-y border-line py-8 sm:grid-cols-2 sm:gap-12">
            <div>
              <h2 className="text-xl font-black text-brand">Payment Receipt</h2>
              <p className="mt-2">
                You'll receive a payment receipt from Stripe in your email shortly.
                <strong> Check your spam folder</strong> if you don't see it in your inbox.
              </p>
            </div>
            <div>
              <h2 className="text-xl font-black text-brand">What's Next?</h2>
              <p className="mt-2">
                {session?.configured
                  ? "Fill in the camp forms in your account. We'll send you more camp information closer to your session date."
                  : "We'll send you additional forms and camp information closer to your session date."}{' '}
                Keep an eye on your email for important updates and preparation materials.
              </p>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            {another && <Link href={NEXT_CHILD} className="btn">Sign up child {count.done + 1} of {count.total}</Link>}
            {session?.user && !asGuest && <Link href={ACCOUNT} className={another ? 'btn btn-line' : 'btn'}>Go to my account</Link>}
            {WEEKS_ANNOUNCED && !another && <Link href={NEXT_CHILD} className="btn btn-line">Register another child</Link>}
            <Link href="/" className={session?.configured || another ? 'btn btn-line' : 'btn'}>Return to Home</Link>
          </div>
          {!another && WEEKS_ANNOUNCED && <p className="mt-6">{ANY_TIME}</p>}
          {movingOn && (
            <p role="status" className="mt-4">
              {another ? `Taking you to child ${count.done + 1}'s sign-up` : 'Taking you to your account'} in a few seconds.{' '}
              <button type="button" onClick={() => setStay(true)} className="link-drawn py-2 font-bold text-brand">Stay on this page</button>
            </p>
          )}
        </div>
      ) : (
        <div className="max-w-2xl">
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

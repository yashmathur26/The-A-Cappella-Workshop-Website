import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { AnimatedCheck } from '@/components/ui/animated-check';
import { CartManager } from '@/lib/cart';

export default function Status() {
  const [location] = useLocation();
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Success when Stripe redirects with ok=1, or when session_id is present (legacy/redirect)
    const success = params.get('ok') === '1' || !!params.get('session_id');
    setIsSuccess(success);
    
    // Clear cart on successful payment
    if (success) {
      CartManager.clearCart();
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
                We'll send you additional forms and camp information closer to your session date.
                Keep an eye on your email for important updates and preparation materials.
              </p>
            </div>
          </div>

          <Link href="/" className="btn mt-10">Return to Home</Link>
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

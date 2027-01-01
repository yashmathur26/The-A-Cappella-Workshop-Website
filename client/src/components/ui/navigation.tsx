import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { ShoppingCart, Menu, X, UserRound } from 'lucide-react';
import { CartManager } from '@/lib/cart';
import { useLocation as useLocationContext } from '@/contexts/LocationContext';
import { useSession } from '@/lib/session';
import shopLogo from "@assets/Screenshot_2025-12-23_at_10.11.39_PM_1766545901890.png";

interface NavigationProps {
  cartCount?: number;
}

// Even padding above and below, so the underline doesn't push the text off centre.
const barLink = 'link-draw whitespace-nowrap !py-1 text-[0.9375rem] font-bold uppercase leading-5 tracking-tight xl:tracking-normal';

export function Navigation({ cartCount = 0 }: NavigationProps) {
  const [location] = useLocation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [currentCartCount, setCurrentCartCount] = useState(cartCount);
  const { currentLocation } = useLocationContext();
  const { data: session } = useSession();
  // Hidden until parent accounts are set up on the server.
  const account = session?.configured
    ? session.user ? (session.user.isAdmin ? { href: '/admin', label: 'Admin' } : { href: '/dashboard', label: 'My Account' }) : { href: '/login', label: 'Sign In' }
    : null;

  useEffect(() => {
    // Force a fresh cart count on mount
    const count = CartManager.getCartCount();
    setCurrentCartCount(count);
    
    const handleStorageChange = () => {
      const freshCount = CartManager.getCartCount();
      setCurrentCartCount(freshCount);
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('cartUpdated', handleStorageChange);
    
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('cartUpdated', handleStorageChange);
    };
  }, []);

  const isActive = (path: string) => {
    if (path === '/' && location === '/') return true;
    if (path === '/newton' && (location === '/newton' || location.startsWith('/newton/'))) return true;
    if (path === '/wayland' && (location === '/wayland' || location.startsWith('/wayland/'))) return true;
    if (path !== '/' && !path.startsWith('/newton') && !path.startsWith('/wayland') && location.startsWith(path)) return true;
    return false;
  };

  const getHomeUrl = () => {
    if (currentLocation === 'newton-wellesley') return '/newton';
    if (currentLocation === 'wayland') return '/wayland';
    return '/';
  };

  const getRegistrationUrl = () => {
    if (currentLocation === 'newton-wellesley') {
      return '/newton/register';
    } else if (currentLocation === 'wayland') {
      return '/wayland/register';
    }
    return '/camp-registration';
  };

  const navLinks = [
    { href: getHomeUrl(), label: 'Home' },
    { href: '/about', label: 'About Us' },
    { href: '/staff', label: 'Teachers & TAs' },
    { href: '/gallery', label: 'Gallery' },
    { href: '/faq', label: 'FAQ' },
  ];

  return (
    <nav className="site-nav sticky top-0 z-50 bg-brand text-white [&_a:focus-visible]:rounded-md [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-white [&_button:focus-visible]:outline-white">
      <div className="wrap">
        <div className="flex h-[72px] items-center justify-between gap-4 lg:h-20">
          <Link href={getHomeUrl()} className="flex shrink-0 items-center gap-3" onClick={() => setIsMenuOpen(false)}>
            <img src={shopLogo} alt="" className="h-12 w-12 rounded-full object-cover xl:h-14 xl:w-14" />
            <span className="whitespace-nowrap text-lg font-black leading-[1.1] tracking-tight xl:text-xl xl:leading-[1.1]">The A Cappella<br />Workshop</span>
          </Link>

          <div className="hidden items-center gap-4 lg:flex xl:gap-7">
            {navLinks.map((link) => (
              <Link key={link.href} href={link.href} aria-current={isActive(link.href) ? 'page' : undefined} className={barLink}>
                {link.label}
              </Link>
            ))}
          </div>

          <div className="flex items-center gap-4 xl:gap-6">
            {account && (
              <Link href={account.href} className="group -mx-2 hidden items-center gap-2 rounded-lg px-2 lg:flex">
                <UserRound size={20} aria-hidden />
                <span className={barLink}>{account.label}</span>
              </Link>
            )}

            <Link href={getRegistrationUrl()} aria-label={currentCartCount > 0 ? `Cart, ${currentCartCount} in it` : 'Cart'} className="relative hidden p-1 lg:block">
              <ShoppingCart size={20} aria-hidden />
              {currentCartCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-white px-1 text-xs font-black leading-none text-brand">
                  {currentCartCount}
                </span>
              )}
            </Link>

            <Link href={getRegistrationUrl()} className="btn btn-white hidden whitespace-nowrap !px-4 !py-3 !text-[0.9375rem] lg:inline-flex xl:!px-6">
              Register Now
            </Link>

            <button
              className="-mr-2 p-2 lg:hidden"
              aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isMenuOpen}
              onClick={() => setIsMenuOpen(!isMenuOpen)}
            >
              {isMenuOpen ? <X size={28} /> : <Menu size={28} />}
            </button>
          </div>
        </div>
      </div>

      <div className="fold absolute inset-x-0 top-full bg-brand lg:!hidden" data-open={isMenuOpen}>
        <div>
          <div className="flex flex-col border-t border-white/25 px-6 pb-6 pt-2">
            {(account ? [...navLinks, account] : navLinks).map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className="border-b border-white/25 py-4 text-xl font-bold uppercase tracking-tight"
                onClick={() => setIsMenuOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            <Link href={getRegistrationUrl()} className="btn btn-white mt-6" onClick={() => setIsMenuOpen(false)}>
              Register Now
            </Link>
          </div>
        </div>
      </div>
    </nav>
  );
}

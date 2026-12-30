import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { ShoppingCart, Menu, X } from 'lucide-react';
import { CartManager } from '@/lib/cart';
import { useLocation as useLocationContext } from '@/contexts/LocationContext';
import shopLogo from "@assets/Screenshot_2025-12-23_at_10.11.39_PM_1766545901890.png";

interface NavigationProps {
  cartCount?: number;
}

export function Navigation({ cartCount = 0 }: NavigationProps) {
  const [location] = useLocation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [currentCartCount, setCurrentCartCount] = useState(cartCount);
  const { currentLocation } = useLocationContext();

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
    <nav className="sticky top-0 z-50 bg-brand text-white">
      <div className="mx-auto max-w-[1360px] px-5 lg:px-10">
        <div className="flex h-[72px] items-center justify-between gap-6 lg:h-[92px]">
          <Link href={getHomeUrl()} className="flex shrink-0 items-center gap-3" onClick={() => setIsMenuOpen(false)}>
            <img
              src={shopLogo}
              alt="The A Cappella Workshop Logo"
              className="h-12 w-12 rounded-full object-cover lg:h-16 lg:w-16"
            />
            <span className="max-w-[9.5rem] text-lg font-black leading-[1.1] tracking-tight lg:text-xl lg:leading-[1.1]">The A Cappella Workshop</span>
          </Link>

          <div className="hidden items-center gap-6 lg:flex xl:gap-9">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className="link-draw whitespace-nowrap text-base font-bold uppercase tracking-tight"
              >
                {link.label}
              </Link>
            ))}
          </div>

          <div className="flex items-center gap-5">
            <Link href={getRegistrationUrl()} className="btn btn-white hidden whitespace-nowrap !px-6 lg:inline-flex">
              Register Now
            </Link>

            <Link href={getRegistrationUrl()} aria-label="Cart" className="relative hidden lg:block">
              <ShoppingCart size={22} />
              {currentCartCount > 0 && (
                <span className="absolute -right-2.5 -top-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-xs font-black text-brand">
                  {currentCartCount}
                </span>
              )}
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
          <div className="flex flex-col border-t border-white/25 px-5 pb-6 pt-2">
            {navLinks.map((link) => (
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

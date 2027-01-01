import { Link } from 'wouter';
import { Instagram, Linkedin, Facebook } from 'lucide-react';
import shopLogo from '@assets/Screenshot_2025-12-23_at_10.11.39_PM_1766545901890.png';

const EMAIL = 'theacappellaworkshop@gmail.com';
const SOCIALS = [
  { name: 'Facebook', icon: Facebook, href: 'https://www.facebook.com/theacappellaworkshop/' },
  { name: 'Instagram', icon: Instagram, href: 'https://www.instagram.com/theacappellaworkshop/' },
  { name: 'LinkedIn', icon: Linkedin, href: 'https://www.linkedin.com/company/the-a-cappella-workshop' },
];

export function Footer() {
  return (
    <footer className="site-footer bg-brand text-white">
      <div className="wrap flex flex-col items-center gap-5 py-8 text-center md:flex-row md:justify-between md:gap-8 md:text-left">
        <div className="flex flex-col items-center gap-3 md:flex-row md:gap-4">
          <img src={shopLogo} alt="" className="h-12 w-12 rounded-full" />
          <a href={`mailto:${EMAIL}`} className="py-2 font-bold"><span className="link-draw">{EMAIL}</span></a>
        </div>
        <div className="flex flex-col items-center gap-3 md:flex-row md:gap-6">
          <ul className="flex items-center gap-1">
            {SOCIALS.map(({ name, icon: Icon, href }) => (
              <li key={name}>
                <a href={href} target="_blank" rel="noopener noreferrer" aria-label={name} title={name} className="grid h-11 w-11 place-items-center rounded-full transition-colors hover:bg-white/15">
                  <Icon size={20} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
          <nav aria-label="Policies" className="flex gap-5 text-sm">
            <Link href="/privacy" className="py-2 hover:underline">Privacy</Link>
            <Link href="/terms" className="py-2 hover:underline">Terms</Link>
          </nav>
          <p className="text-sm text-white/80">© {new Date().getFullYear()} The A Cappella Workshop</p>
        </div>
      </div>
    </footer>
  );
}

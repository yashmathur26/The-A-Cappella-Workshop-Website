import type { ReactNode } from 'react';
import { Mail, Instagram, Linkedin, Facebook } from 'lucide-react';
import shopLogo from '@assets/Screenshot_2025-12-23_at_10.11.39_PM_1766545901890.png';

export function Footer({ children }: { children?: ReactNode }) {
  const socialLinks = [
    {
      name: 'Email',
      icon: Mail,
      href: 'mailto:theacappellaworkshop@gmail.com',
      label: 'theacappellaworkshop@gmail.com',
    },
    {
      name: 'Facebook',
      icon: Facebook,
      href: 'https://www.facebook.com/theacappellaworkshop/',
      label: 'Facebook',
    },
    {
      name: 'Instagram',
      icon: Instagram,
      href: 'https://www.instagram.com/theacappellaworkshop/',
      label: 'Instagram',
    },
    {
      name: 'LinkedIn',
      icon: Linkedin,
      href: 'https://www.linkedin.com/company/the-a-cappella-workshop',
      label: 'LinkedIn',
    },
  ];

  return (
    <footer className="bg-brand text-white">
      <div className="wrap grid items-center gap-8 py-12 lg:grid-cols-[auto_1fr_auto] lg:gap-14">
        <img src={shopLogo} alt="" className="h-24 w-24 rounded-full" />
        <ul className="flex flex-col gap-x-8 gap-y-4 sm:flex-row sm:flex-wrap">
          {socialLinks.map(({ name, icon: Icon, href, label }) => (
            <li key={name}>
              <a
                href={href}
                target={name !== 'Email' ? '_blank' : undefined}
                rel={name !== 'Email' ? 'noopener noreferrer' : undefined}
                className="inline-flex items-center gap-2.5 font-bold"
              >
                <Icon size={20} />
                <span className="link-draw">{label}</span>
              </a>
            </li>
          ))}
        </ul>
        <div className="text-base lg:text-right">
          {children}
          <p>© {new Date().getFullYear()} The A Cappella Workshop. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}

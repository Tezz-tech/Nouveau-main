import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, ScrollRestoration, useLocation, useOutlet } from 'react-router-dom';
import logo from '../../assets/brand/logo-mark-128.webp';
import Button from '../ui/Button.jsx';
import ThemeToggle from '../ui/ThemeToggle.jsx';
import RiskWarning from '../ui/RiskWarning.jsx';
import { useSmoothScroll } from '../../lib/useSmoothScroll.js';
import { apiUrl } from '../../lib/api.js';

const NAV = [
  ['/strategies', 'Strategies'],
  ['/how-it-works', 'How it works'],
  ['/pricing', 'Pricing'],
  ['/faq', 'FAQ'],
];

const FOOTER = {
  Product: [
    ['/strategies', 'Strategies'],
    ['/how-it-works', 'How it works'],
    ['/pricing', 'Pricing'],
  ],
  Company: [
    ['/about', 'About'],
    ['/faq', 'FAQ'],
    ['/contact', 'Contact'],
  ],
  Legal: [
    ['/risk-disclosure', 'Risk disclosure'],
    ['/terms', 'Terms'],
    ['/privacy', 'Privacy'],
    ['/refunds', 'Refund policy'],
    ['/track-record', 'Prediction track record'],
  ],
};

// A build-time fallback; the super-admin setting (Admin > Settings) takes over once loaded.
const REGULATOR_TEXT = import.meta.env.VITE_REGULATOR_TEXT;

function Header() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);

  const link = ({ isActive }) =>
    `rounded-md px-3 py-2 text-sm transition duration-fast ${isActive ? 'text-ink-100' : 'text-ink-400 hover:text-ink-100'}`;

  return (
    <header className="sticky top-0 z-40 border-b border-navy-700/70 bg-navy-950/85 md:backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-8">
        <Link to="/" className="flex items-center gap-3" aria-label="Nouveau Capital home">
          <img src={logo} alt="" width="32" height="32" className="h-8 w-8 object-contain" />
          <span className="font-display text-xl text-ink-100">
            Nouveau <span className="text-gold-400">Capital</span>
          </span>
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} className={link}>
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-1">
          <ThemeToggle />
          <Link
            to="/login"
            className="hidden rounded-md px-3 py-2 text-sm text-ink-400 hover:text-ink-100 sm:block"
          >
            Sign in
          </Link>
          <Link to="/signup" className="hidden sm:block">
            <Button size="sm">Get started</Button>
          </Link>
          <button
            type="button"
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-ink-100 md:hidden"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen((v) => !v)}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 8h16M4 16h16" />}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <nav
          id="mobile-menu"
          aria-label="Mobile"
          className="nv-fade-down border-t border-navy-700 bg-navy-950 md:hidden"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-4">
            {NAV.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                className="rounded-md px-3 py-3 text-ink-100 hover:bg-navy-800"
              >
                {label}
              </NavLink>
            ))}
            <div className="mt-2 grid grid-cols-2 gap-3">
              <Link to="/login">
                <Button variant="secondary" className="w-full">
                  Sign in
                </Button>
              </Link>
              <Link to="/signup">
                <Button className="w-full">Get started</Button>
              </Link>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}

/** The footer's registration text: the build-time value first, then the live setting. */
function useRegulatorText() {
  const [text, setText] = useState(REGULATOR_TEXT ?? '');
  useEffect(() => {
    fetch(apiUrl('/public'))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.regulatorText && setText(d.regulatorText))
      .catch(() => {});
  }, []);
  return text;
}

function Footer() {
  const regulatorText = useRegulatorText();
  return (
    <footer className="mt-24 border-t border-navy-700 bg-navy-900/40">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-8">
        <div className="grid gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div>
            <div className="flex items-center gap-3">
              <img src={logo} alt="" width="28" height="28" className="h-7 w-7 object-contain" />
              <span className="font-display text-xl text-ink-100">
                Nouveau <span className="text-gold-400">Capital</span>
              </span>
            </div>
            <p className="mt-4 max-w-xs text-sm text-ink-400">
              AI strategy copy trading. Your money stays in your own broker account, and you can
              disconnect at any time.
            </p>
          </div>
          {Object.entries(FOOTER).map(([title, items]) => (
            <nav key={title} aria-label={title}>
              <h2 className="text-xs uppercase tracking-wider text-ink-400">{title}</h2>
              <ul className="mt-4 space-y-3 text-sm">
                {items.map(([to, label]) => (
                  <li key={to}>
                    <Link to={to} className="text-ink-100 hover:text-gold-400">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 space-y-4 border-t border-navy-700 pt-8">
          <RiskWarning />
          {regulatorText && <p className="text-xs text-ink-400">{regulatorText}</p>}
          <p className="text-xs text-ink-400">
            © {new Date().getFullYear()} Nouveau Capital. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}

/**
 * Marketing shell: header, route outlet, footer. Page entrance is a CSS animation keyed on the
 * path (no JavaScript animation engine in the first bundle); reduced motion collapses it globally.
 */
export default function PublicLayout() {
  useSmoothScroll();
  const location = useLocation();
  const outlet = useOutlet();
  // No entrance animation on the first (prerendered) load: it would hold the content at opacity 0
  // and delay the largest paint. Later navigations animate.
  const firstPath = useRef(location.pathname);
  const animate = location.pathname !== firstPath.current;
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-gold-fill focus:px-4 focus:py-2 focus:text-on-gold"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" key={location.pathname} className={animate ? 'nv-page-in' : undefined}>
        {outlet}
      </main>
      <Footer />
      <ScrollRestoration />
    </>
  );
}

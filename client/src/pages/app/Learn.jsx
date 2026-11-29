import { useState } from 'react';
import { GUIDES } from '../../content/education.js';

const WHATSAPP = import.meta.env.VITE_SUPPORT_WHATSAPP;

/** Short guides, one open at a time. Shareable on WhatsApp. */
export default function Learn() {
  const [open, setOpen] = useState(null);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl text-ink-100">Learn</h1>
        <p className="mt-2 max-w-xl text-sm text-ink-400">
          Short guides in plain words. Nothing here is financial advice, and trading can lose money.
        </p>
      </header>
      <ul className="space-y-3">
        {GUIDES.map((g) => {
          const isOpen = open === g.id;
          const text = `${g.title}\n\n${g.body[0]}\n\nRead more on Nouveau: ${window.location.origin}`;
          return (
            <li key={g.id} className="rounded-xl border border-navy-700 bg-navy-900">
              <h2>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : g.id)}
                  className="flex w-full items-center justify-between gap-4 p-5 text-left"
                >
                  <span className="font-display text-xl text-ink-100">{g.title}</span>
                  <span className="shrink-0 text-xs text-ink-400">{g.minutes} min read</span>
                </button>
              </h2>
              {isOpen && (
                <div className="space-y-3 border-t border-navy-700 p-5 text-sm leading-relaxed text-ink-400">
                  {g.body.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(text)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-gold-400 underline underline-offset-2"
                  >
                    Share on WhatsApp
                  </a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {WHATSAPP && (
        <p className="text-sm text-ink-400">
          Questions?{' '}
          <a
            href={`https://wa.me/${WHATSAPP}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-gold-400 underline underline-offset-2"
          >
            Chat with us on WhatsApp
          </a>
          .
        </p>
      )}
    </div>
  );
}

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';

const day = (d) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** A personal link, WhatsApp first, and who has joined with it. No rewards are promised. */
export default function Referrals() {
  const { data, isLoading } = useQuery({
    queryKey: ['referrals'],
    queryFn: () => get('/me/referrals'),
  });
  const [copied, setCopied] = useState(false);
  if (isLoading) return <p className="text-ink-400">Loading…</p>;

  const link = `${window.location.origin}/signup?ref=${data.code}`;
  const message = `I use Nouveau to copy trading strategies on my own broker account. My money stays with my broker. Take a look: ${link}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the link is selectable below */
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-3xl text-ink-100">Invite friends</h1>
      <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
        <p className="max-w-xl text-sm text-ink-400">
          Share your link. Only share Nouveau with people you would be comfortable explaining the
          risks to: trading can lose money.
        </p>
        <p className="break-all rounded-md border border-navy-700 bg-navy-800 p-3 font-mono text-sm text-ink-100">
          {link}
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
          >
            Share on WhatsApp
          </a>
          <Button variant="secondary" onClick={copy}>
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">
          People who joined ({data.referred.length})
        </h2>
        {!data.referred.length ? (
          <p className="mt-3 text-sm text-ink-400">Nobody yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-navy-700 text-sm">
            {data.referred.map((p, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-3">
                <span className="text-ink-100">{p.name}</span>
                <span className="text-ink-400">
                  Joined {day(p.joinedAt)} ·{' '}
                  {p.subscribed ? 'started a strategy' : 'not started yet'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

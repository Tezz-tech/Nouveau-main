import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import { useExperienceMode, useMoney, symbolName } from '../../lib/me.js';
import Button from '../../components/ui/Button.jsx';
import { Pnl } from '../../components/app/dashboard.jsx';
import { StoryItem } from '../../components/app/Story.jsx';
import { groupByDay } from '../../lib/story.js';
import Analytics from './Analytics.jsx';

const when = (d) =>
  new Date(d).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Autopilot reads as a day-by-day story; Pro gets the same data as a compact table. */
export default function Activity() {
  const mode = useExperienceMode();
  const qc = useQueryClient();
  const [filter, setFilter] = useState('all');
  const refresh = () => qc.invalidateQueries({ queryKey: ['activity'] });
  useSocketEvent('trade:opened', refresh);
  useSocketEvent('trade:closed', refresh);

  const q = useInfiniteQuery({
    queryKey: ['activity', 'all'],
    initialPageParam: null,
    queryFn: ({ pageParam }) =>
      get(`/me/activity?limit=30${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`),
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const { money } = useMoney();
  const pages = q.data?.pages ?? [];
  const weekly = pages[0]?.weekly;
  const items = pages
    .flatMap((p) => p.items)
    .filter((t) => filter === 'all' || t.status === filter);

  if (q.isLoading) return <p className="text-ink-400">Loading…</p>;
  return (
    <div className="space-y-6">
      <h1 className="text-3xl text-ink-100">{mode === 'pro' ? 'Activity' : 'What happened'}</h1>

      {weekly && weekly.trades > 0 && (
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <h2 className="font-display text-xl text-ink-100">This week</h2>
          <p className="mt-2 text-sm text-ink-400">
            {weekly.trades} trade{weekly.trades === 1 ? '' : 's'} closed and {weekly.wins} made
            money. Net result <Pnl value={weekly.net} />
            {weekly.best != null && weekly.best > 0 && (
              <> The best one made {money(weekly.best, { signed: true })}.</>
            )}
          </p>
        </section>
      )}

      {mode === 'pro' && (
        <>
          <Analytics />
          <h2 className="font-display text-2xl text-ink-100">Trades</h2>
        </>
      )}

      <div role="group" aria-label="Show" className="flex gap-2">
        {[
          ['all', 'All'],
          ['open', 'Open'],
          ['closed', 'Closed'],
        ].map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={filter === v}
            onClick={() => setFilter(v)}
            className={`min-h-9 rounded-full border px-4 text-sm ${filter === v ? 'border-gold-500 text-gold-400' : 'border-navy-700 text-ink-400 hover:text-ink-100'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {!items.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          No trades to show yet. When a strategy places a trade on your account, it appears here
          straight away.
        </p>
      )}

      {mode === 'autopilot' ? (
        groupByDay(items).map((g) => (
          <section key={g.label}>
            <h2 className="text-sm uppercase tracking-wider text-ink-400">{g.label}</h2>
            <ul className="mt-1 rounded-xl border border-navy-700 bg-navy-900 px-5">
              {g.items.map((t) => (
                <StoryItem key={t.id} t={t} />
              ))}
            </ul>
          </section>
        ))
      ) : (
        <div className="overflow-x-auto rounded-xl border border-navy-700 bg-navy-900 p-4">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Copied trades, newest first</caption>
            <thead className="text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className="py-2 pr-4">Time</th>
                <th className="pr-4">Strategy</th>
                <th className="pr-4">Trade</th>
                <th className="pr-4 text-right">Open</th>
                <th className="pr-4 text-right">Close</th>
                <th className="text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.id} className="border-t border-navy-700">
                  <td className="py-2 pr-4 text-ink-100">{when(t.eventAt)}</td>
                  <td className="pr-4 text-ink-400">{t.strategy?.name}</td>
                  <td className="pr-4 text-ink-100">
                    {t.side.toUpperCase()} {symbolName(t.symbol)}{' '}
                    <span className="text-ink-400">{t.volume}</span>
                  </td>
                  <td className="pr-4 text-right tabular-nums text-ink-400">{t.openPrice ?? ''}</td>
                  <td className="pr-4 text-right tabular-nums text-ink-400">
                    {t.status === 'open' ? 'open' : (t.closePrice ?? '')}
                  </td>
                  <td className="text-right">
                    {t.status === 'closed' ? <Pnl value={t.netDisplay} /> : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {q.hasNextPage && (
        <Button
          variant="secondary"
          loading={q.isFetchingNextPage}
          onClick={() => q.fetchNextPage()}
        >
          Show older
        </Button>
      )}
    </div>
  );
}

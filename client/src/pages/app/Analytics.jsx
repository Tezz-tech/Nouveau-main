import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import PnlBadge from '../../components/ui/PnlBadge.jsx';
import Term from '../../components/app/Term.jsx';

/** Pro analytics, shown on the Activity page: closed-trade results per strategy, in each account's currency. */
export default function Analytics() {
  const { data, isLoading } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => get('/me/analytics').then((d) => d.strategies),
  });
  if (isLoading) return <p className="text-ink-400">Loading…</p>;
  const rows = data ?? [];

  return (
    <div className="space-y-6">
      <h2 className="font-display text-2xl text-ink-100">Performance</h2>
      <p className="max-w-2xl text-sm text-ink-400">
        Results from closed trades copied to your accounts, shown in each account&apos;s own
        currency. Trades still open are not counted. Past results do not predict future ones.
      </p>
      {!rows.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          Nothing to analyse yet.{' '}
          <Link to="/app/strategies" className="text-gold-400 underline">
            Start a strategy
          </Link>{' '}
          and results appear after its first closed trade.
        </p>
      )}
      {rows.map((x) => {
        const c = x.currency ?? 'USD';
        return (
          <section
            key={x.subscriptionId}
            className="rounded-xl border border-navy-700 bg-navy-900 p-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-xl text-ink-100">{x.strategy.name}</h3>
              <span className="text-xs capitalize text-ink-400">{x.status.replace('_', ' ')}</span>
            </div>
            {x.trades === 0 ? (
              <p className="mt-3 text-sm text-ink-400">No closed trades yet.</p>
            ) : (
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-4">
                {[
                  ['Trades', x.trades],
                  [<Term key="w" id="win_rate" />, `${x.winRatePct}%`],
                  [<Term key="p" id="profit_factor" />, x.profitFactor ?? 'n/a'],
                  ['Sharpe-style ratio', x.sharpe ?? 'needs 10+ trading days'],
                  ['Average trade', formatMoney(x.avgTrade, c, { signed: true })],
                  ['Best trade', formatMoney(x.best, c, { signed: true })],
                  ['Worst trade', formatMoney(x.worst, c, { signed: true })],
                  [
                    <span key="d">
                      Realised <Term id="drawdown" />
                    </span>,
                    formatMoney(-x.maxDrawdown, c),
                  ],
                ].map(([label, value], i) => (
                  <div key={i}>
                    <dt className="text-xs text-ink-400">{label}</dt>
                    <dd className="mt-1 tabular-nums text-ink-100">{value}</dd>
                  </div>
                ))}
                <div className="col-span-2 sm:col-span-4">
                  <dt className="text-xs text-ink-400">Net profit (closed trades)</dt>
                  <dd className="mt-1">
                    <PnlBadge value={x.net}>{formatMoney(x.net, c, { signed: true })}</PnlBadge>
                  </dd>
                </div>
              </dl>
            )}
          </section>
        );
      })}
    </div>
  );
}

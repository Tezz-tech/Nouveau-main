import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import { useMoney } from '../../lib/me.js';
import PnlBadge from '../ui/PnlBadge.jsx';

const TimeSeriesChart = lazy(() => import('../charts/TimeSeriesChart.jsx'));

/** Summary of everything on screen at home, kept fresh by the live feed. */
export function useSummary(range) {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['summary'] });
    qc.invalidateQueries({ queryKey: ['activity'] });
  };
  useSocketEvent('trade:opened', refresh);
  useSocketEvent('trade:closed', refresh);
  useSocketEvent('subscription:updated', refresh);
  useSocketEvent('account:updated', refresh);
  return useQuery({
    queryKey: ['summary', range],
    queryFn: () => get(`/me/summary?range=${range}`),
    refetchInterval: 60_000,
  });
}

const ALERTS = {
  account_disconnected: (a) => ({
    text: `Your broker account #${a.login} is disconnected, so copying is on hold. Reconnect to continue.`,
    to: `/app/accounts/${a.accountId}`,
    cta: 'Reconnect',
    tone: 'error',
  }),
  payment_overdue: () => ({
    text: 'A subscription payment is overdue. Copying will pause soon unless you pay.',
    to: '/app/billing',
    cta: 'Pay now',
    tone: 'error',
  }),
  payment_paused: () => ({
    text: 'Copying is paused because a payment is overdue. Pay and it restarts by itself.',
    to: '/app/billing',
    cta: 'Pay now',
    tone: 'error',
  }),
  fee_paused: () => ({
    text: 'Copying is paused because a performance fee is unpaid. Pay it and copying restarts by itself.',
    to: '/app/billing',
    cta: 'See the fee',
    tone: 'error',
  }),
  fee_due: (a) => ({
    text: `A performance fee is ready to pay${a.dueAt ? `, due ${new Date(a.dueAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}.`,
    to: `/app/billing/fees/${a.statementId}`,
    cta: 'View and pay',
    tone: 'pending',
  }),
  stop_out: () => ({
    text: 'Copying paused because your loss limit was reached. You can resume it when you are ready.',
    to: '/app/subscriptions',
    cta: 'Review',
    tone: 'error',
  }),
  payment_needed: (a) => ({
    text: 'You chose a strategy but have not paid yet, so nothing is being copied.',
    to: `/app/billing/checkout/${a.subscriptionId}`,
    cta: 'Pay to start',
    tone: 'pending',
  }),
};

/** Things the person has to act on, plainly worded. */
export function Alerts({ alerts = [] }) {
  if (!alerts.length) return null;
  return (
    <div role="region" className="space-y-2" aria-label="Needs your attention">
      {alerts.map((a, i) => {
        const v = ALERTS[a.type]?.(a);
        if (!v) return null;
        return (
          <div
            key={`${a.type}-${i}`}
            role={v.tone === 'error' ? 'alert' : 'status'}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm ${v.tone === 'error' ? 'border-loss/50' : 'border-gold-500/50'}`}
          >
            <span className="max-w-xl text-ink-100">{v.text}</span>
            <Link to={v.to} className="text-gold-400 underline underline-offset-2">
              {v.cta}
            </Link>
          </div>
        );
      })}
    </div>
  );
}

export const RANGES = [
  ['7d', 'Week'],
  ['30d', 'Month'],
  ['all', 'All'],
];

/** Equity line with range toggles. Values arrive in minor units and are shown in major. */
export function EquityChart({ series, range, onRange, ranges = RANGES, label }) {
  const data = (series ?? []).map((p) => ({ t: p.t, v: p.v / 100 }));
  return (
    <div>
      <div role="group" aria-label="Chart range" className="mb-3 flex gap-2">
        {ranges.map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-pressed={range === value}
            onClick={() => onRange(value)}
            className={`min-h-9 rounded-full border px-4 text-sm ${range === value ? 'border-gold-500 text-gold-400' : 'border-navy-700 text-ink-400 hover:text-ink-100'}`}
          >
            {name}
          </button>
        ))}
      </div>
      {data.length > 1 ? (
        <Suspense fallback={<div className="h-[240px] animate-pulse rounded-md bg-navy-800" />}>
          <TimeSeriesChart data={data} height={240} label={label} />
        </Suspense>
      ) : (
        <p className="flex h-[240px] items-center justify-center rounded-md border border-dashed border-navy-700 px-6 text-center text-sm text-ink-400">
          Your line appears here once your account has a day or two of history.
        </p>
      )}
    </div>
  );
}

/** "+₦3,250" with an arrow, so colour is never the only signal. */
export function Pnl({ value }) {
  const { money } = useMoney();
  return <PnlBadge value={value}>{money(value, { signed: true })}</PnlBadge>;
}

/** A small stat for dashboards. */
export function Stat({ label, children, hint }) {
  return (
    <div className="rounded-lg border border-navy-700 bg-navy-900 p-4">
      <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
      <div className="mt-2 font-display text-2xl tabular-nums text-ink-100">{children}</div>
      {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
    </div>
  );
}

/** Used by both homes when the person has not finished getting started. */
export function NextStep({ accounts, subs }) {
  if (!accounts?.total)
    return (
      <div className="rounded-xl border border-gold-500/50 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Connect your broker account</h2>
        <p className="mt-2 max-w-xl text-sm text-ink-400">
          Strategies trade on your own broker account, so we need to connect it first. We recommend
          a new Exness account. Your money stays with your broker.
        </p>
        <Link
          to="/app/accounts"
          className="mt-4 inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          Connect an account
        </Link>
      </div>
    );
  if (!subs?.some((s) => !['cancelled', 'expired'].includes(s.status)))
    return (
      <div className="rounded-xl border border-gold-500/50 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Choose a strategy</h2>
        <p className="mt-2 max-w-xl text-sm text-ink-400">
          Your account is connected. Pick a strategy to start copying its trades.
        </p>
        <Link
          to="/app/strategies"
          className="mt-4 inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          See strategies
        </Link>
      </div>
    );
  return null;
}

import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../../lib/api.js';
import { useSocketEvent } from '../../../lib/socket.js';
import { formatMoney } from '../../../lib/format.js';
import { COIN_LABEL } from '../../../lib/coins.js';
import Button from '../../../components/ui/Button.jsx';
import Markdown from '../../../components/ui/Markdown.jsx';
import CryptoPanel from '../../../components/CryptoPanel.jsx';
import { PredictionCard, PredictionNote } from '../../../components/app/predictions.jsx';
import disclaimer from '../../../content/legal/predictions-disclaimer.md?raw';
import { useContent } from '../../../lib/policy.js';

const field =
  'mt-1 min-h-10 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-sm text-ink-100 focus:border-gold-500 focus:outline-none';

/** Pro users must accept the predictions disclaimer (a separate, versioned document) first. */
function DisclaimerGate({ version }) {
  const qc = useQueryClient();
  const text = useContent('predictions-disclaimer', disclaimer);
  const [ok, setOk] = useState(false);
  const accept = useMutation({
    mutationFn: () => post('/predictions/disclaimer', { doc: 'predictions', version }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pred'] }),
  });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-3xl text-ink-100">Before you see predictions</h1>
      <div
        tabIndex={0}
        role="region"
        aria-label="Predictions disclaimer"
        className="max-h-96 overflow-y-auto rounded-xl border border-navy-700 bg-navy-900 p-5 text-sm"
      >
        <Markdown source={text} />
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-ink-100">
        <input
          type="checkbox"
          checked={ok}
          onChange={(e) => setOk(e.target.checked)}
          className="mt-1 h-5 w-5 accent-[rgb(var(--gold-500))]"
        />
        I have read the disclaimer and I understand that predictions are not financial advice.
      </label>
      {accept.error && (
        <p role="alert" className="text-sm text-loss">
          {accept.error.message}
        </p>
      )}
      <Button disabled={!ok} loading={accept.isPending} onClick={() => accept.mutate()}>
        Continue
      </Button>
    </div>
  );
}

/** Buy 30 days of live access, by card or crypto. */
function PlanPanel({ plan, coins }) {
  const [crypto, setCrypto] = useState(null);
  const [coin, setCoin] = useState('');
  const start = useMutation({
    mutationFn: (body) => post('/predictions/plan/checkout', body),
    onSuccess: ({ payment }) =>
      payment.provider === 'paystack'
        ? window.location.assign(payment.checkoutUrl)
        : setCrypto(payment),
  });
  if (crypto) return <CryptoPanel initial={crypto} />;
  if (!plan.priceUsdCents) return null;
  const chosen = coin || coins[0];
  return (
    <div className="space-y-3 rounded-xl border border-gold-500/40 bg-navy-900 p-5 text-sm">
      <p className="text-ink-100">
        {plan.includedWithSubscription
          ? 'Live access comes with any active strategy subscription, or '
          : 'Get live access: '}
        {formatMoney(plan.priceUsdCents, 'USD')} for 30 days. You see every call the moment it is
        published, with all its levels.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Button
          loading={start.isPending && start.variables?.provider === 'paystack'}
          onClick={() => start.mutate({ provider: 'paystack' })}
        >
          Pay by card
        </Button>
        <label className="text-ink-400">
          <span className="sr-only">Coin</span>
          <select
            value={chosen}
            onChange={(e) => setCoin(e.target.value)}
            className={`${field} w-48`}
          >
            {coins.map((c) => (
              <option key={c} value={c}>
                {COIN_LABEL[c] ?? c.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="secondary"
          loading={start.isPending && start.variables?.provider === 'nowpayments'}
          onClick={() => start.mutate({ provider: 'nowpayments', payCurrency: chosen })}
        >
          Pay with crypto
        </Button>
      </div>
      {start.error && (
        <p role="alert" className="text-loss">
          {start.error.message}
        </p>
      )}
    </div>
  );
}

function FeedBody({ status }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    symbol: '',
    timeframe: '',
    status: '',
    minConfidence: '',
    open: '',
  });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  qs.set('limit', '40');
  const refresh = () => qc.invalidateQueries({ queryKey: ['pred', 'list'] });
  useSocketEvent('prediction:new', refresh);
  useSocketEvent('prediction:updated', refresh);
  const { data } = useQuery({
    queryKey: ['pred', 'list', qs.toString()],
    queryFn: () => get(`/predictions?${qs}`),
    refetchInterval: 60_000,
  });
  const { data: billing } = useQuery({
    queryKey: ['billing'],
    queryFn: () => get('/billing/summary'),
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const preview = data?.access === 'preview';

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl text-ink-100">Predictions</h1>
          <p className="mt-1 text-sm text-ink-400">
            Forecasts from our AI bots, graded by the platform. Every result is kept, including the
            losses.
          </p>
        </div>
        <nav aria-label="Predictions" className="flex gap-4 text-sm">
          <Link
            to="/app/predictions/track-record"
            className="text-gold-400 underline underline-offset-2"
          >
            Track record
          </Link>
          <Link
            to="/app/predictions/watchlist"
            className="text-gold-400 underline underline-offset-2"
          >
            Watchlist and alerts
          </Link>
        </nav>
      </header>
      <PredictionNote />
      {preview && (
        <div role="status" className="space-y-3">
          <p className="rounded-lg border border-navy-700 p-4 text-sm text-ink-400">
            Calls at 50% confidence or below are free and appear live. Stronger calls (above 50%)
            are for paying members: free members see them {status.plan.previewDelayMinutes} minutes
            after they are published, with the levels hidden until they settle.
          </p>
          {billing && <PlanPanel plan={status.plan} coins={billing.payCurrencies} />}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-5">
        <label className="text-sm text-ink-400">
          Symbol
          <select value={f.symbol} onChange={set('symbol')} className={field}>
            <option value="">All</option>
            {status.symbols.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Timeframe
          <select value={f.timeframe} onChange={set('timeframe')} className={field}>
            <option value="">All</option>
            {status.timeframes.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Status
          <select value={f.status} onChange={set('status')} className={field}>
            <option value="">All</option>
            {[
              'pending',
              'triggered',
              'tp1_hit',
              'tp2_hit',
              'tp3_hit',
              'sl_hit',
              'expired',
              'invalidated',
            ].map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Confidence at least
          <input
            type="number"
            min="0"
            max="100"
            value={f.minConfidence}
            onChange={set('minConfidence')}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Show
          <select value={f.open} onChange={set('open')} className={field}>
            <option value="">Everything</option>
            <option value="true">Open only</option>
          </select>
        </label>
      </div>
      {!data && <p className="text-ink-400">Loading…</p>}
      {data && !data.items.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          {preview
            ? 'No free calls right now. Stronger calls appear here after a short delay, locked.'
            : 'No predictions match. New ones appear here the moment they are published.'}
        </p>
      )}
      <ul className="space-y-3">
        {data?.items.map((p) => (
          <PredictionCard key={p.id} p={p} />
        ))}
      </ul>
    </div>
  );
}

export default function Feed() {
  const { data, error } = useQuery({
    queryKey: ['pred', 'status'],
    queryFn: () => get('/predictions/status'),
    retry: false,
  });
  // Not in Pro mode, or switched off here: the feature is simply not there.
  if (error?.status === 404) return <Navigate to="/app" replace />;
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!data) return <p className="text-ink-400">Loading…</p>;
  if (data.disclaimer.accepted !== data.disclaimer.current)
    return <DisclaimerGate version={data.disclaimer.current} />;
  return <FeedBody status={data} />;
}

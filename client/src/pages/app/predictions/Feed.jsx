import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../../lib/api.js';
import { useSocketEvent } from '../../../lib/socket.js';
import Button from '../../../components/ui/Button.jsx';
import Markdown from '../../../components/ui/Markdown.jsx';
import { PredictionCard, PredictionNote } from '../../../components/app/predictions.jsx';
import { EXAMPLE_PREDICTIONS, EXAMPLES_AS_OF } from '../../../content/examplePredictions.js';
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
  const hasFilters = Object.values(f).some(Boolean);
  const refresh = () => qc.invalidateQueries({ queryKey: ['pred', 'list'] });
  useSocketEvent('prediction:new', refresh);
  useSocketEvent('prediction:updated', refresh);
  const { data, error, isPending, refetch, isFetching } = useQuery({
    queryKey: ['pred', 'list', qs.toString()],
    queryFn: () => get(`/predictions?${qs}`),
    refetchInterval: 60_000,
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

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
      <p className="inline-flex rounded-full border border-profit/40 px-3 py-1 text-xs text-profit">
        Free · full access
      </p>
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
      {isPending && <p className="text-ink-400">Loading predictions…</p>}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-loss/40 p-4"
        >
          <p className="text-sm text-loss">
            {data
              ? 'We could not refresh predictions. Showing the latest results we have.'
              : 'Predictions could not be loaded. Please try again.'}
          </p>
          <Button size="sm" variant="secondary" loading={isFetching} onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      )}
      {data && !data.items.length && (
        <div className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          {hasFilters ? (
            <div className="space-y-3">
              <p>No predictions match these filters.</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setF({
                    symbol: '',
                    timeframe: '',
                    status: '',
                    minConfidence: '',
                    open: '',
                  })
                }
              >
                Clear filters
              </Button>
            </div>
          ) : (
            <p>
              No predictions have been published yet. Predictions are free to view; new calls appear
              here when an active bot publishes them.
            </p>
          )}
        </div>
      )}
      {data && !data.items.length && !hasFilters && (
        <section aria-labelledby="example-predictions" className="space-y-3">
          <h2 id="example-predictions" className="font-display text-xl text-ink-100">
            What a prediction looks like
          </h2>
          <p className="text-sm text-ink-400">
            These are examples, written to show the layout. Do not trade on them. They are not
            graded and are not part of the track record.
          </p>
          <ul className="space-y-3">
            {EXAMPLE_PREDICTIONS.map((p) => (
              <PredictionCard key={p.id} p={p} example asOf={EXAMPLES_AS_OF} />
            ))}
          </ul>
        </section>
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
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['pred', 'status'],
    queryFn: () => get('/predictions/status'),
    retry: false,
  });
  if (error)
    return (
      <div role="alert" className="mx-auto max-w-xl space-y-3 rounded-lg border border-loss/40 p-5">
        <h1 className="text-xl text-ink-100">Predictions are unavailable</h1>
        <p className="text-sm text-ink-400">
          {error.status === 404
            ? 'Predictions are temporarily unavailable. Please try again later.'
            : 'We could not load predictions. Please try again.'}
        </p>
        <Button size="sm" loading={isFetching} onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!data) return <p className="text-ink-400">Loading…</p>;
  if (data.disclaimer.accepted !== data.disclaimer.current)
    return <DisclaimerGate version={data.disclaimer.current} />;
  return <FeedBody status={data} />;
}

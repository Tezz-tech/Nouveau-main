import { lazy, Suspense } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get } from '../../../lib/api.js';
import { useSocketEvent } from '../../../lib/socket.js';
import PnlBadge from '../../../components/ui/PnlBadge.jsx';
import {
  Confidence,
  Countdown,
  PredictionNote,
  StatusChip,
} from '../../../components/app/predictions.jsx';

const PredictionChart = lazy(() => import('../../../components/charts/PredictionChart.jsx'));
const fmt = (n) => Number(n).toLocaleString('en', { maximumFractionDigits: 5 });

export default function Detail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['pred', id] });
    qc.invalidateQueries({ queryKey: ['pred', id, 'chart'] });
  };
  useSocketEvent('prediction:updated', (e) => e.id === id && refresh());
  const { data: p, error } = useQuery({
    queryKey: ['pred', id],
    queryFn: () => get(`/predictions/${id}`).then((d) => d.prediction),
  });
  const { data: chart } = useQuery({
    queryKey: ['pred', id, 'chart'],
    queryFn: () => get(`/predictions/${id}/chart`),
    enabled: Boolean(p) && !p.locked,
    refetchInterval: p && !p.resolved ? 60_000 : false,
  });
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!p) return <p className="text-ink-400">Loading…</p>;

  return (
    <div className="space-y-6">
      <Link to="/app/predictions" className="text-sm text-ink-400 hover:text-ink-100">
        ← Predictions
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl text-ink-100">
            {p.symbol}{' '}
            <span className={p.direction === 'buy' ? 'text-profit' : 'text-loss'}>
              {p.direction === 'buy' ? '▲ Buy' : '▼ Sell'}
            </span>
          </h1>
          <p className="mt-1 text-sm text-ink-400">
            {p.timeframe} · {p.botName} · published{' '}
            {new Date(p.publishedAt).toLocaleString('en-GB')}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusChip status={p.status} resolved={p.resolved} />
          <Countdown until={p.validUntil} resolved={p.resolved} />
        </div>
      </header>

      {p.overridden && (
        <p role="status" className="rounded-lg border border-gold-500/50 p-3 text-sm text-ink-100">
          Nouveau corrected this result by hand ({p.overridden.reason}). The platform&apos;s own
          grade was: {p.overridden.was.replace('_', ' ')}.
        </p>
      )}
      {p.invalidation && (
        <p role="status" className="rounded-lg border border-navy-700 p-3 text-sm text-ink-400">
          Withdrawn by the bot before it triggered: {p.invalidation.reason}
        </p>
      )}

      {p.locked ? (
        <p className="rounded-xl border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          This is a stronger call (above 50% confidence), which is for paying members. The levels
          and reasoning are hidden until it is settled. With live access you see them as it happens.
        </p>
      ) : (
        <>
          <section className="rounded-xl border border-navy-700 bg-navy-900 p-5">
            {chart?.candles?.length ? (
              <Suspense
                fallback={<div className="h-[320px] animate-pulse rounded-md bg-navy-800" />}
              >
                <PredictionChart candles={chart.candles} prediction={p} />
              </Suspense>
            ) : (
              <p className="py-10 text-center text-sm text-ink-400">
                The chart appears once there is price data.
              </p>
            )}
          </section>
          <section className="rounded-xl border border-navy-700 bg-navy-900 p-5">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
              <div>
                <dt className="text-xs text-ink-400">Entry zone</dt>
                <dd className="tabular-nums text-ink-100">
                  {fmt(p.entryZone.from)} to {fmt(p.entryZone.to)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-400">Stop loss</dt>
                <dd className="tabular-nums text-loss">{fmt(p.stopLoss)}</dd>
              </div>
              {p.takeProfits.map((tp, i) => (
                <div key={i}>
                  <dt className="text-xs text-ink-400">TP{i + 1}</dt>
                  <dd className="tabular-nums text-profit">{fmt(tp)}</dd>
                </div>
              ))}
              <div>
                <dt className="text-xs text-ink-400">Model confidence</dt>
                <dd>
                  <Confidence value={p.confidence} />
                </dd>
              </div>
            </dl>
            <h2 className="mt-5 text-sm uppercase tracking-wider text-ink-400">Why</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-100">{p.rationale}</p>
          </section>
        </>
      )}

      {p.resolved && p.outcome && (
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-5 text-sm">
          <h2 className="font-display text-lg text-ink-100">Result</h2>
          <p className="mt-2 flex flex-wrap items-center gap-3 text-ink-400">
            Graded by the platform on {new Date(p.outcome.resolvedAt).toLocaleString('en-GB')}.
            {p.outcome.resultR != null && (
              <PnlBadge value={p.outcome.resultR}>
                {p.outcome.resultR > 0 ? '+' : ''}
                {p.outcome.resultR}R
              </PnlBadge>
            )}
            {p.outcome.resultPips != null && (
              <span className="tabular-nums">{p.outcome.resultPips} pips</span>
            )}
          </p>
          <p className="mt-2 text-xs text-ink-400">
            1R is the distance from the entry to the stop loss.{' '}
            <Link to="/track-record/methodology" className="underline">
              How we grade
            </Link>
            .
          </p>
        </section>
      )}
      <PredictionNote />
    </div>
  );
}

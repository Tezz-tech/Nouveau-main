import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Info } from '../ui/icons.jsx';
import PnlBadge from '../ui/PnlBadge.jsx';
import { entryTime } from '../../lib/entryTime.js';

export const STATUS = {
  pending: ['Waiting for entry', 'plain'],
  triggered: ['In play', 'warn'],
  tp1_hit: ['TP1 hit', 'good'],
  tp2_hit: ['TP2 hit', 'good'],
  tp3_hit: ['TP3 hit', 'good'],
  sl_hit: ['Stopped out', 'bad'],
  expired: ['Expired', 'plain'],
  invalidated: ['Withdrawn', 'warn'],
};
const TONE = {
  plain: 'border-navy-700 text-ink-400',
  warn: 'border-gold-500/60 text-gold-400',
  good: 'border-profit/60 text-profit',
  bad: 'border-loss/60 text-loss',
};

/** The status, with text as well as colour. It updates live as the platform grades the call. */
export function StatusChip({ status, resolved }) {
  const [label, tone] = STATUS[status] ?? [status, 'plain'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${TONE[tone]}`}
    >
      {status === 'triggered' && (
        <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      )}
      {label}
      {!resolved && ['tp1_hit', 'tp2_hit'].includes(status) && (
        <span className="text-ink-400"> · still open</span>
      )}
    </span>
  );
}

/** A half-circle gauge. It shows the model's confidence, which is not a probability of profit. */
export function Confidence({ value }) {
  return (
    <div
      className="inline-flex items-center gap-2"
      role="img"
      aria-label={`Model confidence ${value} out of 100`}
    >
      <div aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-navy-700">
        <div className="h-full rounded-full bg-gold-500" style={{ width: `${value}%` }} />
      </div>
      <span className="text-xs tabular-nums text-ink-100">{value}</span>
    </div>
  );
}

/** "2h 14m left" counting down, or "ended". */
export function Countdown({ until, resolved }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (resolved) return undefined;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [resolved]);
  if (resolved) return <span className="text-ink-400">Ended</span>;
  const left = new Date(until).getTime() - now;
  if (left <= 0) return <span className="text-ink-400">Ending</span>;
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  return (
    <span className="tabular-nums text-ink-400">
      {h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m}m` : `${m}m`} left
    </span>
  );
}

/** When to look for the entry, or when it happened. */
export function EntryTime({ p }) {
  const when = entryTime(p);
  if (!when) return null;
  return (
    <p className="mt-3 text-sm text-ink-400">
      {when.label}: <span className="text-ink-100">{when.text}</span>
    </p>
  );
}

/** Shown on every surface that shows a prediction. */
export function PredictionNote() {
  return (
    <p className="flex gap-2 text-xs text-ink-400">
      <Info size={14} className="mt-0.5 shrink-0" />
      <span>
        Not financial advice · trading involves risk.{' '}
        <Link
          to="/app/predictions"
          state={{ disclaimer: true }}
          className="underline underline-offset-2"
        >
          Disclaimer
        </Link>
        . Confidence is the model&apos;s own score, not a chance of winning.
      </span>
    </p>
  );
}

const fmt = (n) => (n == null ? '' : Number(n).toLocaleString('en', { maximumFractionDigits: 5 }));

/** `example` draws an illustration: clearly marked, with its reason shown, and not a link. */
export function PredictionCard({ p, example = false, asOf }) {
  const Box = example ? 'div' : Link;
  return (
    <li>
      <Box
        {...(!example && { to: `/app/predictions/${p.id}` })}
        className={`block rounded-xl border bg-navy-900 p-5 ${
          example
            ? 'border-dashed border-gold-500/50'
            : 'border-navy-700 transition hover:border-gold-500/50'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-ink-100">
              {p.symbol}{' '}
              <span className={p.direction === 'buy' ? 'text-profit' : 'text-loss'}>
                {p.direction === 'buy' ? '▲ Buy' : '▼ Sell'}
              </span>
            </h2>
            <p className="text-xs text-ink-400">
              {p.timeframe} · {p.botName}
              {!example &&
                ` · ${new Date(p.publishedAt).toLocaleString('en-GB', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`}
            </p>
          </div>
          {example ? (
            <span className="rounded-full border border-gold-500/60 px-2.5 py-1 text-xs text-gold-400">
              Example · not a live call
            </span>
          ) : (
            <StatusChip status={p.status} resolved={p.resolved} />
          )}
        </div>
        {p.locked ? (
          <p className="mt-4 rounded-md border border-dashed border-navy-700 p-3 text-sm text-ink-400">
            Prediction details are temporarily unavailable.
          </p>
        ) : (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
            <div>
              <dt className="text-xs text-ink-400">Entry</dt>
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
          </dl>
        )}
        {!p.locked && <EntryTime p={p} />}
        {example && <p className="mt-4 text-sm text-ink-400">{p.rationale}</p>}
        {example && p.fundamentals && (
          <div className="mt-3 border-t border-navy-700 pt-3">
            <h3 className="text-xs text-ink-400">Fundamentals, as of {asOf}</h3>
            <p className="mt-1 text-sm text-ink-400">{p.fundamentals}</p>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Confidence value={p.confidence} />
          <span className="flex items-center gap-3 text-xs">
            {p.resolved && p.outcome?.resultR != null && (
              <PnlBadge value={p.outcome.resultR}>
                {p.outcome.resultR > 0 ? '+' : ''}
                {p.outcome.resultR}R
              </PnlBadge>
            )}
            {p.overridden && <span className="text-gold-400">Corrected by Nouveau</span>}
            {!example && <Countdown until={p.validUntil} resolved={p.resolved} />}
          </span>
        </div>
      </Box>
    </li>
  );
}

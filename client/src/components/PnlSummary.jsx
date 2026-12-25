import { formatMoney } from '../lib/format.js';

/** Profit and loss over all closed trades, one block per currency. */
export default function PnlSummary({ summary }) {
  if (!summary?.length) return null;
  return summary.map((s) => {
    const money = (v) => formatMoney(v, s.currency, { signed: true });
    const tone = (v) => (v < 0 ? 'text-loss' : v > 0 ? 'text-profit' : 'text-ink-100');
    const moved = s.profit - s.loss;
    const share = moved ? Math.round((s.profit / moved) * 100) : 0;
    return (
      <section
        key={s.currency}
        aria-label={`Profit and loss in ${s.currency}`}
        className="rounded-xl border border-navy-700 bg-navy-900 p-5"
      >
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            ['Net P/L', money(s.net), tone(s.net)],
            ['Total profit', money(s.profit), tone(s.profit)],
            ['Total loss', money(s.loss), tone(s.loss)],
            ['Winning trades', `${s.wins} of ${s.trades}`, 'text-ink-100'],
          ].map(([label, value, colour]) => (
            <div key={label}>
              <dt className="text-xs uppercase tracking-wider text-ink-400">{label}</dt>
              <dd className={`mt-1 text-xl tabular-nums ${colour}`}>{value}</dd>
            </div>
          ))}
        </dl>
        {moved > 0 && (
          <div
            role="img"
            aria-label={`Profit ${share}%, loss ${100 - share}%`}
            className="mt-4 flex h-2 overflow-hidden rounded-full bg-loss"
          >
            <div className="bg-profit" style={{ width: `${share}%` }} />
          </div>
        )}
      </section>
    );
  });
}

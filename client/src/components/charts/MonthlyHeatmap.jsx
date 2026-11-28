import { formatPct } from '../../lib/format.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Monthly returns grid. Each cell shows its value as text, so colour is a hint, not the only signal.
 * @param {{months: {year: number, month: number, pct: number}[]}} props
 */
export default function MonthlyHeatmap({ months }) {
  const years = [...new Set(months.map((m) => m.year))].sort();
  const byKey = new Map(months.map((m) => [`${m.year}-${m.month}`, m.pct]));
  const scale = Math.max(...months.map((m) => Math.abs(m.pct)), 1);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-1 text-xs tabular-nums">
        <caption className="sr-only">Monthly returns by year</caption>
        <thead>
          <tr>
            <th scope="col" className="w-12" />
            {MONTHS.map((m) => (
              <th key={m} scope="col" className="pb-1 text-center font-normal text-ink-400">
                {m}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y}>
              <th scope="row" className="pr-2 text-left font-normal text-ink-400">
                {y}
              </th>
              {MONTHS.map((_, mi) => {
                const pct = byKey.get(`${y}-${mi}`);
                if (pct === undefined)
                  return <td key={mi} className="rounded bg-navy-800/40 py-2" />;
                const tone = pct >= 0 ? 'var(--profit)' : 'var(--loss)';
                const alpha = 0.12 + 0.5 * Math.min(1, Math.abs(pct) / scale);
                return (
                  <td
                    key={mi}
                    className="rounded py-2 text-center text-ink-100"
                    style={{ background: `rgb(${tone} / ${alpha.toFixed(2)})` }}
                  >
                    {formatPct(pct, { signed: true })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

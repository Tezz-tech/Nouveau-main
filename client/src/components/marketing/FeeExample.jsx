import { formatMoney } from '../../lib/format.js';

/**
 * Worked example of the performance fee with a high-water mark (illustrative figures, 25% fee).
 * The real maths lives in packages/shared/fees.js (Phase 5); this table only explains it.
 */
const ROWS = [
  {
    month: 'Month 1',
    result: 100_000,
    peak: 100_000,
    fee: 25_000,
    note: 'New profit above your previous peak, so the fee applies.',
  },
  {
    month: 'Month 2',
    result: -40_000,
    peak: 100_000,
    fee: 0,
    note: 'A loss month: no performance fee.',
  },
  {
    month: 'Month 3',
    result: 30_000,
    peak: 100_000,
    fee: 0,
    note: 'Still below your previous peak: no fee on winning back losses.',
  },
  {
    month: 'Month 4',
    result: 50_000,
    peak: 140_000,
    fee: 10_000,
    note: 'Only the part above the previous peak (₦40,000) is charged.',
  },
];

export default function FeeExample() {
  return (
    <div className="overflow-x-auto rounded-lg border border-navy-700">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Example of how the performance fee is calculated</caption>
        <thead className="bg-navy-900 text-xs uppercase tracking-wider text-ink-400">
          <tr>
            <th scope="col" className="px-5 py-3 font-normal">
              Month
            </th>
            <th scope="col" className="px-5 py-3 font-normal">
              Net result
            </th>
            <th scope="col" className="px-5 py-3 font-normal">
              Fee (25%)
            </th>
            <th scope="col" className="px-5 py-3 font-normal">
              What happened
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-navy-700 tabular-nums">
          {ROWS.map((r) => (
            <tr key={r.month}>
              <th scope="row" className="px-5 py-4 font-medium text-ink-100">
                {r.month}
              </th>
              <td className="px-5 py-4 text-ink-100">
                {formatMoney(r.result * 100, 'NGN', { signed: true })}
              </td>
              <td className="px-5 py-4 text-ink-100">{formatMoney(r.fee * 100, 'NGN')}</td>
              <td className="px-5 py-4 text-ink-400">{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

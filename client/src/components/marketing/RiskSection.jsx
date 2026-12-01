import Reveal from '../ui/Reveal.jsx';
import PnlBadge from '../ui/PnlBadge.jsx';
import SampleDataNotice from '../ui/SampleDataNotice.jsx';
import { useShowcase } from '../../lib/showcase.js';
import { formatMoney, formatPct } from '../../lib/format.js';

const EXAMPLE_NGN = 500_000;

/** The honest-numbers section: worst month and biggest drop, in naira, for every strategy. */
export default function RiskSection() {
  const { strategies } = useShowcase();
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:px-8" aria-labelledby="risk-title">
      <Reveal>
        <p className="text-sm uppercase tracking-widest text-gold-500">Honest about risk</p>
        <h2 id="risk-title" className="mt-3 max-w-2xl text-3xl text-ink-100 sm:text-4xl">
          We show the bad months too.
        </h2>
        <p className="mt-4 max-w-2xl text-ink-400">
          Every strategy loses money some months. Here is the worst month each one has had, applied
          to {formatMoney(EXAMPLE_NGN * 100, 'NGN')}.
        </p>
      </Reveal>

      <Reveal className="mt-8 overflow-x-auto rounded-lg border border-navy-700">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">
            Worst month and biggest drop for each strategy, applied to ₦500,000
          </caption>
          <thead className="bg-navy-900 text-xs uppercase tracking-wider text-ink-400">
            <tr>
              <th scope="col" className="px-5 py-3 font-normal">
                Strategy
              </th>
              <th scope="col" className="px-5 py-3 font-normal">
                Worst month
              </th>
              <th scope="col" className="px-5 py-3 font-normal">
                On ₦500,000
              </th>
              <th scope="col" className="px-5 py-3 font-normal">
                Biggest drop
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700 tabular-nums">
            {strategies.map((s) => {
              const loss = Math.round(EXAMPLE_NGN * (s.stats.worstMonth.pct / 100)) * 100;
              return (
                <tr key={s.slug}>
                  <th scope="row" className="px-5 py-4 font-medium text-ink-100">
                    {s.name}
                  </th>
                  <td className="px-5 py-4">
                    <PnlBadge value={s.stats.worstMonth.pct}>
                      {formatPct(s.stats.worstMonth.pct)}
                    </PnlBadge>
                  </td>
                  <td className="px-5 py-4 text-ink-100">{formatMoney(loss, 'NGN')}</td>
                  <td className="px-5 py-4 text-ink-100">{formatPct(-s.stats.maxDrawdownPct)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Reveal>
      <div className="mt-4">
        <SampleDataNotice />
      </div>
    </section>
  );
}

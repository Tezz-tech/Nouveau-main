import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import StrategyCard from '../components/marketing/StrategyCard.jsx';
import SampleDataNotice from '../components/ui/SampleDataNotice.jsx';
import RiskWarning from '../components/ui/RiskWarning.jsx';
import { useShowcase } from '../lib/showcase.js';

const SORTS = {
  popular: ['Most copied', (a, b) => b.copiers - a.copiers],
  return: [
    'Highest 12-month return',
    (a, b) => b.stats.last12MonthsReturnPct - a.stats.last12MonthsReturnPct,
  ],
  drawdown: ['Smallest biggest-drop', (a, b) => a.stats.maxDrawdownPct - b.stats.maxDrawdownPct],
  risk: ['Lowest risk first', (a, b) => a.riskLevel - b.riskLevel],
};

const chip = (on) =>
  `min-h-11 rounded-full border px-4 text-sm transition duration-fast ${on ? 'border-gold-500 bg-gold-500/10 text-ink-100' : 'border-navy-700 text-ink-400 hover:border-navy-500 hover:text-ink-100'}`;

export default function Strategies() {
  const { strategies: all } = useShowcase();
  const [params, setParams] = useSearchParams();
  const risks = (params.get('risk') ?? '').split(',').filter(Boolean).map(Number);
  const market = params.get('market') ?? '';
  const sort = SORTS[params.get('sort')] ? params.get('sort') : 'popular';
  const markets = useMemo(() => [...new Set(all.flatMap((s) => s.markets))].sort(), [all]);

  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const toggleRisk = (r) =>
    set('risk', (risks.includes(r) ? risks.filter((x) => x !== r) : [...risks, r]).join(','));

  const list = all
    .filter(
      (s) =>
        (!risks.length || risks.includes(s.riskLevel)) && (!market || s.markets.includes(market)),
    )
    .sort(SORTS[sort][1]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-8">
      <p className="text-sm uppercase tracking-widest text-gold-500">Strategies</p>
      <h1 className="mt-3 max-w-2xl text-4xl text-ink-100 sm:text-5xl">
        Find a strategy that fits how much risk you can accept.
      </h1>
      <p className="mt-4 max-w-2xl text-ink-400">
        Return is shown next to the biggest drop, because the second number is the one that decides
        whether you can stay the course.
      </p>

      <div
        className="mt-8 space-y-4 rounded-lg border border-navy-700 bg-navy-900 p-4 sm:p-6"
        role="group"
        aria-label="Filters"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-xs uppercase tracking-wider text-ink-400">Risk</span>
          {[1, 2, 3, 4, 5].map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={risks.includes(r)}
              onClick={() => toggleRisk(r)}
              className={chip(risks.includes(r))}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm text-ink-400">
            <span className="block text-xs uppercase tracking-wider">Market</span>
            <select
              value={market}
              onChange={(e) => set('market', e.target.value)}
              className="mt-1 min-h-11 rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100"
            >
              <option value="">All markets</option>
              {markets.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="text-sm text-ink-400">
            <span className="block text-xs uppercase tracking-wider">Sort by</span>
            <select
              value={sort}
              onChange={(e) => set('sort', e.target.value === 'popular' ? '' : e.target.value)}
              className="mt-1 min-h-11 rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100"
            >
              {Object.entries(SORTS).map(([k, [label]]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {(risks.length > 0 || market) && (
            <button
              type="button"
              className="min-h-11 text-sm text-gold-400 underline underline-offset-4"
              onClick={() => setParams({}, { replace: true })}
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      <p className="mt-6 text-sm text-ink-400" aria-live="polite">
        {list.length} {list.length === 1 ? 'strategy' : 'strategies'}
      </p>
      {list.length ? (
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          {list.map((s) => (
            <StrategyCard key={s.slug} strategy={s} />
          ))}
        </div>
      ) : (
        <div className="mt-6 rounded-lg border border-dashed border-navy-700 p-10 text-center text-ink-400">
          No strategy matches these filters. Try removing one.
        </div>
      )}

      <div className="mt-8 space-y-3">
        <SampleDataNotice />
        <RiskWarning />
      </div>
    </div>
  );
}

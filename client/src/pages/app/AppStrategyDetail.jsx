import { lazy, Suspense } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { useExperienceMode } from '../../lib/me.js';
import { formatPct } from '../../lib/format.js';
import RiskMeter from '../../components/ui/RiskMeter.jsx';
import RiskWarning from '../../components/ui/RiskWarning.jsx';
import PnlBadge from '../../components/ui/PnlBadge.jsx';
import Term from '../../components/app/Term.jsx';
import StartStrategy from '../../components/app/StartStrategy.jsx';
import Fact from '../../components/app/Fact.jsx';

const TimeSeriesChart = lazy(() => import('../../components/charts/TimeSeriesChart.jsx'));

export default function AppStrategyDetail() {
  const { slug } = useParams();
  const mode = useExperienceMode();
  const { data: s, error } = useQuery({
    queryKey: ['strategy', slug],
    queryFn: () => get(`/strategies/${slug}`).then((d) => d.strategy),
  });
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!s) return <p className="text-ink-400">Loading…</p>;
  const st = s.stats ?? {};
  const live = s.status === 'live';

  return (
    <div className="space-y-6">
      <Link to="/app/strategies" className="text-sm text-ink-400 hover:text-ink-100">
        ← Strategies
      </Link>
      <header>
        <h1 className="text-3xl text-ink-100">{s.name}</h1>
        <p className="mt-1 text-ink-400">{s.tagline}</p>
        <div className="mt-3">
          <RiskMeter level={s.riskLevel} />
        </div>
      </header>

      <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">What this strategy does</h2>
        <p className="text-sm leading-relaxed text-ink-400">{s.whatItDoes ?? s.description}</p>
        {s.badMonth && (
          <>
            <h2 className="font-display text-xl text-ink-100">What a bad month looked like</h2>
            <p className="text-sm leading-relaxed text-ink-400">{s.badMonth}</p>
          </>
        )}
      </section>

      {st.equity?.length > 1 && (
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <h2 className="font-display text-xl text-ink-100">History</h2>
          <Suspense fallback={<div className="h-[260px] animate-pulse rounded-md bg-navy-800" />}>
            <TimeSeriesChart
              data={st.equity}
              height={260}
              label={`${s.name} historical equity curve`}
            />
          </Suspense>
          <div className="mt-3">
            <RiskWarning compact />
          </div>
        </section>
      )}

      {
        <details
          open={mode === 'pro'}
          className="rounded-xl border border-navy-700 bg-navy-900 p-6"
        >
          <summary className="cursor-pointer font-display text-xl text-ink-100">
            {mode === 'pro' ? 'Key numbers' : 'See detailed stats'}
          </summary>
          <dl className="mt-4 grid grid-cols-2 gap-5 text-sm sm:grid-cols-4">
            <Fact label="Last 12 months">
              <PnlBadge value={st.last12MonthsReturnPct ?? 0}>
                {formatPct(st.last12MonthsReturnPct ?? 0, { signed: true })}
              </PnlBadge>
            </Fact>
            <Fact label="Total return">
              {st.totalReturnPct != null ? formatPct(st.totalReturnPct, { signed: true }) : 'n/a'}
            </Fact>
            <Fact label={<Term id="drawdown">Biggest drop</Term>}>
              {st.maxDrawdownPct != null ? formatPct(-st.maxDrawdownPct) : 'n/a'}
            </Fact>
            <Fact label={<Term id="win_rate" />}>{st.winRatePct ?? 'n/a'}%</Fact>
            <Fact label={<Term id="profit_factor" />}>{st.profitFactor ?? 'n/a'}</Fact>
            <Fact label="Trades">{st.trades ?? 'n/a'}</Fact>
            <Fact label="Profitable months">
              {st.profitableMonthsPct != null ? `${st.profitableMonthsPct}%` : 'n/a'}
            </Fact>
            <Fact label="Average hold">
              {st.avgHoldMin != null ? `${Math.round(st.avgHoldMin / 60)} h` : 'n/a'}
            </Fact>
            <Fact label="Best month">
              {st.bestMonth ? formatPct(st.bestMonth.pct, { signed: true }) : 'n/a'}
            </Fact>
            <Fact label="Worst month">{st.worstMonth ? formatPct(st.worstMonth.pct) : 'n/a'}</Fact>
            <Fact label="Markets">{s.markets.join(', ')}</Fact>
            <Fact label="Copiers">{s.copiers}</Fact>
          </dl>
        </details>
      }

      {live ? (
        <StartStrategy strategy={s} />
      ) : (
        <p role="status" className="rounded-lg border border-navy-700 p-5 text-sm text-ink-400">
          This strategy is not taking new subscribers right now.
        </p>
      )}
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { recommendStrategy } from '@nouveau/shared/experience';
import { get } from '../../lib/api.js';
import { useExperienceMode, useMe } from '../../lib/me.js';
import { formatMoney, formatPct } from '../../lib/format.js';
import RiskMeter from '../../components/ui/RiskMeter.jsx';
import PnlBadge from '../../components/ui/PnlBadge.jsx';
import Term from '../../components/app/Term.jsx';
import Fact from '../../components/app/Fact.jsx';
import { RISK_FIT_TEXT, usePublicSettings } from '../../lib/policy.js';
import { MAX_RISK_LEVEL } from '@nouveau/shared/experience';

function AutopilotCard({ s, recommended, warn }) {
  const [more, setMore] = useState(false);
  const monthly = s.plans.find((p) => p.interval === 'monthly') ?? s.plans[0];
  return (
    <li className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl text-ink-100">{s.name}</h2>
          <p className="mt-1 text-sm text-ink-400">{s.tagline}</p>
        </div>
        {recommended && (
          <span className="rounded-full border border-gold-500/60 px-3 py-1 text-xs text-gold-400">
            Suggested for you
          </span>
        )}
      </div>
      {warn && (
        <p
          role="note"
          className="mt-4 rounded-md border border-gold-500/50 p-3 text-sm text-ink-100"
        >
          {RISK_FIT_TEXT}
        </p>
      )}
      <dl className="mt-5 grid gap-5 sm:grid-cols-2">
        <div>
          <dt className="text-xs uppercase tracking-wider text-ink-400">What this strategy does</dt>
          <dd className="mt-1 text-sm text-ink-100">{s.whatItDoes ?? s.description}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-ink-400">
            How risky is it (<Term id="risk_level" />)
          </dt>
          <dd className="mt-2">
            <RiskMeter level={s.riskLevel} />
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-ink-400">What it costs</dt>
          <dd className="mt-1 text-sm text-ink-100">
            {formatMoney(monthly.priceUsdCents, 'USD')} a month, plus a{' '}
            <Term id="performance_fee" /> of {s.performanceFeePct}% of profit it makes you.
          </dd>
        </div>
        {s.badMonth && (
          <div>
            <dt className="text-xs uppercase tracking-wider text-ink-400">
              What a bad month looked like
            </dt>
            <dd className="mt-1 text-sm text-ink-100">{s.badMonth}</dd>
          </div>
        )}
      </dl>
      {more && s.stats && (
        <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-navy-700 pt-5 text-sm sm:grid-cols-4">
          <Fact label="Last 12 months">
            <PnlBadge value={s.stats.last12MonthsReturnPct ?? 0}>
              {formatPct(s.stats.last12MonthsReturnPct ?? 0, { signed: true })}
            </PnlBadge>
          </Fact>
          <Fact label={<Term id="drawdown">Biggest drop</Term>}>
            {formatPct(-(s.stats.maxDrawdownPct ?? 0))}
          </Fact>
          <Fact label={<Term id="win_rate" />}>{s.stats.winRatePct ?? 'n/a'}%</Fact>
          <Fact label={<Term id="profit_factor" />}>{s.stats.profitFactor ?? 'n/a'}</Fact>
        </dl>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <Link
          to={`/app/strategies/${s.slug}`}
          className="inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          See and start
        </Link>
        <button
          type="button"
          onClick={() => setMore((m) => !m)}
          aria-expanded={more}
          className="text-sm text-ink-400 underline underline-offset-2 hover:text-ink-100"
        >
          {more ? 'Hide detailed stats' : 'See detailed stats'}
        </button>
      </div>
    </li>
  );
}

function ProTable({ list }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-navy-700 bg-navy-900 p-4">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Strategies and their historical statistics</caption>
        <thead className="text-xs uppercase tracking-wider text-ink-400">
          <tr>
            <th className="py-2 pr-4">Strategy</th>
            <th className="pr-4">Risk</th>
            <th className="pr-4 text-right">12 mo</th>
            <th className="pr-4 text-right">Max DD</th>
            <th className="pr-4 text-right">Win rate</th>
            <th className="pr-4 text-right">PF</th>
            <th className="pr-4 text-right">Fee</th>
            <th className="text-right">From</th>
          </tr>
        </thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id} className="border-t border-navy-700">
              <td className="py-3 pr-4">
                <Link
                  to={`/app/strategies/${s.slug}`}
                  className="text-gold-400 underline underline-offset-2"
                >
                  {s.name}
                </Link>
                <span className="block text-xs text-ink-400">
                  {s.markets.slice(0, 3).join(' · ')}
                </span>
              </td>
              <td className="pr-4">
                <RiskMeter level={s.riskLevel} />
              </td>
              <td className="pr-4 text-right tabular-nums">
                {s.stats ? formatPct(s.stats.last12MonthsReturnPct ?? 0, { signed: true }) : 'n/a'}
              </td>
              <td className="pr-4 text-right tabular-nums">
                {s.stats ? formatPct(-(s.stats.maxDrawdownPct ?? 0)) : 'n/a'}
              </td>
              <td className="pr-4 text-right tabular-nums">{s.stats?.winRatePct ?? 'n/a'}%</td>
              <td className="pr-4 text-right tabular-nums">{s.stats?.profitFactor ?? 'n/a'}</td>
              <td className="pr-4 text-right tabular-nums">{s.performanceFeePct}%</td>
              <td className="text-right tabular-nums">
                {formatMoney(Math.min(...s.plans.map((p) => p.priceUsdCents)), 'USD', {
                  decimals: 0,
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AppStrategies() {
  const mode = useExperienceMode();
  const { data: me } = useMe();
  const { data, isLoading } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const { data: pub } = usePublicSettings();
  if (isLoading) return <p className="text-ink-400">Loading…</p>;
  const mode_ = pub?.riskToleranceMode ?? 'warn';
  const cap = MAX_RISK_LEVEL[me?.onboarding?.riskResult] ?? 5;
  const all = data ?? [];
  const bold = (s) => mode_ !== 'off' && s.riskLevel > cap;
  const list = mode_ === 'hide' ? all.filter((s) => !bold(s)) : all;
  const hiddenCount = all.length - list.length;
  const pick =
    mode === 'autopilot' && me?.onboarding.goal && me.onboarding.riskResult
      ? recommendStrategy(list, { goal: me.onboarding.goal, risk: me.onboarding.riskResult })
      : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl text-ink-100">Strategies</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-400">
            Past results only. They do not predict the future, and every strategy can lose money.
          </p>
        </div>
        <Link
          to="/app/subscriptions"
          className="text-sm text-gold-400 underline underline-offset-2"
        >
          My strategies
        </Link>
      </header>
      {!list.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          No strategies are open right now. Check back soon.
        </p>
      )}
      {hiddenCount > 0 && (
        <p role="note" className="rounded-lg border border-navy-700 p-4 text-sm text-ink-400">
          {hiddenCount} bolder {hiddenCount === 1 ? 'strategy is' : 'strategies are'} hidden because
          you said you prefer to avoid big swings. You can retake the risk questions in Settings.
        </p>
      )}
      {mode === 'pro' ? (
        <ProTable list={list} />
      ) : (
        <ul className="space-y-4">
          {list.map((s) => (
            <AutopilotCard
              key={s.id}
              s={s}
              recommended={pick?.strategy.slug === s.slug}
              warn={mode_ === 'warn' && bold(s)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

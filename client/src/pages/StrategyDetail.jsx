import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Button from '../components/ui/Button.jsx';
import PnlBadge from '../components/ui/PnlBadge.jsx';
import RiskMeter from '../components/ui/RiskMeter.jsx';
import RiskWarning from '../components/ui/RiskWarning.jsx';
import SampleDataNotice from '../components/ui/SampleDataNotice.jsx';
import MonthlyHeatmap from '../components/charts/MonthlyHeatmap.jsx';
import DistributionBars from '../components/charts/DistributionBars.jsx';
import { useShowcase } from '../lib/showcase.js';
import { formatMoney, formatPct } from '../lib/format.js';
import NotFound from './NotFound.jsx';

// The chart library is the heaviest dependency, so it loads only when this page is opened.
const TimeSeriesChart = lazy(() => import('../components/charts/TimeSeriesChart.jsx'));

const TRADE_DELAY_MIN = 30; // becomes a super-admin setting later

const RISK_COPY = {
  1: 'Very low: small, infrequent swings. Losses are usually shallow.',
  2: 'Low: small positions and steady trading. Drops happen, but are usually modest.',
  3: 'Medium: expect noticeable ups and downs, and some losing months in a row.',
  4: 'High: large swings. A bad stretch can take a meaningful share of your balance.',
  5: 'Very high: the biggest swings. A bad month can be severe. Use only money you can afford to see fall sharply.',
};

const RANGES = [
  ['3M', 91],
  ['6M', 182],
  ['1Y', 365],
  ['All', Infinity],
];

function Stat({ label, children }) {
  return (
    <div>
      <dt className="text-xs text-ink-400">{label}</dt>
      <dd className="mt-1 text-lg tabular-nums text-ink-100">{children}</dd>
    </div>
  );
}

function Panel({ title, children, note }) {
  return (
    <section className="rounded-lg border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">{title}</h2>
      {note && <p className="mt-1 text-sm text-ink-400">{note}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function YourAmount({ s }) {
  const [amount, setAmount] = useState(500000);
  const worst = Math.round(amount * (s.stats.worstMonth.pct / 100));
  const drop = Math.round(amount * (s.stats.maxDrawdownPct / 100));
  return (
    <Panel title="What a bad month looked like" note={s.badMonth}>
      <label className="block max-w-xs text-sm text-ink-400">
        If you had (₦)
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={amount}
          onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
          className="mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 tabular-nums text-ink-100 focus:border-gold-500 focus:outline-none"
        />
      </label>
      <dl className="mt-5 grid gap-6 sm:grid-cols-2">
        <Stat label={`Worst month (${formatPct(s.stats.worstMonth.pct)})`}>
          <PnlBadge value={worst}>{formatMoney(worst * 100, 'NGN', { signed: true })}</PnlBadge>
        </Stat>
        <Stat label={`Biggest drop from a peak (${formatPct(-s.stats.maxDrawdownPct)})`}>
          <PnlBadge value={-drop}>{formatMoney(-drop * 100, 'NGN')}</PnlBadge>
        </Stat>
      </dl>
      <p className="mt-4 text-xs text-ink-400">
        Based on history. A future bad month can be worse.
      </p>
    </Panel>
  );
}

export default function StrategyDetail() {
  const { slug } = useParams();
  const { strategies, ngnPerUsd } = useShowcase();
  const s = strategies.find((x) => x.slug === slug);
  const [range, setRange] = useState('All');

  const equity = useMemo(() => {
    if (!s) return [];
    const days = RANGES.find(([k]) => k === range)[1];
    const cut = s.equity.at(-1).t - days * 86400;
    const slice = s.equity.filter((p) => p.t >= cut);
    const base = slice[0].v;
    return slice.map((p) => ({ t: p.t, v: (p.v / base) * 100 })); // rebased to 100 at the start of the range
  }, [s, range]);

  if (!s) return <NotFound />;
  const monthly = s.plans.find((p) => p.interval === 'monthly');
  const quarterly = s.plans.find((p) => p.interval === 'quarterly');
  const ngn = (cents) => formatMoney(Math.round((cents / 100) * ngnPerUsd) * 100, 'NGN');
  const trades = s.recentTrades;

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-8">
      <nav aria-label="Breadcrumb" className="text-sm text-ink-400">
        <Link to="/strategies" className="hover:text-ink-100">
          Strategies
        </Link>{' '}
        <span aria-hidden="true">/</span> <span className="text-ink-100">{s.name}</span>
      </nav>

      <header className="mt-6 max-w-3xl">
        <h1 className="text-4xl text-ink-100 sm:text-5xl">{s.name}</h1>
        <p className="mt-3 text-lg text-ink-400">{s.tagline}</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ink-400">
          <RiskMeter level={s.riskLevel} />
          <span>{s.markets.join(' · ')}</span>
          <span>
            {s.timeframe} · {s.style}
          </span>
        </div>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <SampleDataNotice />

          <Panel
            title="Historical equity"
            note="Starts at 100 at the beginning of the period shown. Past performance does not predict future results."
          >
            <div className="mb-4 flex gap-2" role="group" aria-label="Time range">
              {RANGES.map(([k]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={range === k}
                  onClick={() => setRange(k)}
                  className={`min-h-9 rounded-full border px-4 text-sm ${range === k ? 'border-gold-500 bg-gold-500/10 text-ink-100' : 'border-navy-700 text-ink-400 hover:text-ink-100'}`}
                >
                  {k}
                </button>
              ))}
            </div>
            <Suspense
              fallback={
                <div
                  className="h-[320px] animate-pulse rounded-md bg-navy-800"
                  aria-label="Loading chart"
                />
              }
            >
              <TimeSeriesChart
                data={equity}
                label={`${s.name} historical equity curve, ${range}`}
              />
            </Suspense>
          </Panel>

          <Panel title="Key numbers">
            <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
              <Stat label="Total return (24 mo)">
                <PnlBadge value={s.stats.totalReturnPct}>
                  {formatPct(s.stats.totalReturnPct, { signed: true })}
                </PnlBadge>
              </Stat>
              <Stat label="Last 12 months">
                <PnlBadge value={s.stats.last12MonthsReturnPct}>
                  {formatPct(s.stats.last12MonthsReturnPct, { signed: true })}
                </PnlBadge>
              </Stat>
              <Stat label="Biggest drop">{formatPct(-s.stats.maxDrawdownPct)}</Stat>
              <Stat label="Winning trades">{Math.round(s.stats.winRatePct)}%</Stat>
              <Stat label="Profit factor">{s.stats.profitFactor.toFixed(2)}</Stat>
              <Stat label="Trades">{s.stats.trades.toLocaleString('en')}</Stat>
              <Stat label="Average hold">
                {s.stats.avgHoldMin >= 120
                  ? `${(s.stats.avgHoldMin / 60).toFixed(1)} h`
                  : `${s.stats.avgHoldMin} min`}
              </Stat>
              <Stat label="Winning months">{Math.round(s.stats.profitableMonthsPct)}%</Stat>
            </dl>
          </Panel>

          <Panel title="Monthly returns">
            <MonthlyHeatmap months={s.monthly} />
          </Panel>

          <Panel
            title="Drops from the previous peak"
            note="How far below its highest point the strategy was at each moment."
          >
            <Suspense fallback={<div className="h-[200px] animate-pulse rounded-md bg-navy-800" />}>
              <TimeSeriesChart
                data={s.drawdown}
                variant="drawdown"
                valueSuffix="%"
                height={200}
                label={`${s.name} drawdown over time`}
              />
            </Suspense>
          </Panel>

          <Panel
            title="Trade results"
            note="Each bar counts trades by how much of the account they won or lost."
          >
            <DistributionBars buckets={s.distribution} />
          </Panel>

          <YourAmount s={s} />

          <Panel
            title="Recent closed trades"
            note={`Shown with a ${TRADE_DELAY_MIN}-minute delay. Wins and losses are both listed.`}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm tabular-nums">
                <caption className="sr-only">Recent closed trades</caption>
                <thead className="text-xs uppercase tracking-wider text-ink-400">
                  <tr>
                    <th scope="col" className="py-2 font-normal">
                      Closed
                    </th>
                    <th scope="col" className="font-normal">
                      Symbol
                    </th>
                    <th scope="col" className="font-normal">
                      Side
                    </th>
                    <th scope="col" className="text-right font-normal">
                      Result
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-700">
                  {trades.map((t) => (
                    <tr key={t.closedAt + t.symbol}>
                      <td className="py-3 text-ink-400">
                        {new Date(t.closedAt * 1000).toLocaleString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          timeZone: 'UTC',
                        })}{' '}
                        UTC
                      </td>
                      <td className="text-ink-100">{t.symbol}</td>
                      <td className="text-ink-400">{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
                      <td className="text-right">
                        <PnlBadge value={t.pnlPct}>
                          {formatPct(t.pnlPct, { signed: true, decimals: 2 })}
                        </PnlBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="What this strategy does">
            <p className="leading-relaxed text-ink-400">{s.whatItDoes}</p>
          </Panel>
          <Panel title="How risky is it?">
            <RiskMeter level={s.riskLevel} />
            <p className="mt-3 text-ink-400">{RISK_COPY[s.riskLevel]}</p>
          </Panel>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-lg border border-navy-700 bg-navy-900 p-6">
            <h2 className="font-display text-xl text-ink-100">What it costs</h2>
            <dl className="mt-5 space-y-4 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-400">Monthly</dt>
                <dd className="text-right tabular-nums text-ink-100">
                  {formatMoney(monthly.priceUsdCents, 'USD', { decimals: 0 })}
                  <span className="block text-xs text-ink-400">≈ {ngn(monthly.priceUsdCents)}</span>
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-400">Quarterly</dt>
                <dd className="text-right tabular-nums text-ink-100">
                  {formatMoney(quarterly.priceUsdCents, 'USD', { decimals: 0 })}
                  <span className="block text-xs text-ink-400">
                    ≈ {ngn(quarterly.priceUsdCents)}
                  </span>
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-t border-navy-700 pt-4">
                <dt className="text-ink-400">Performance fee</dt>
                <dd className="text-right text-ink-100">
                  {s.performanceFeePct}% of net profit above your previous peak
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-400">Minimum balance</dt>
                <dd className="tabular-nums text-ink-100">
                  {formatMoney(s.minBalanceUsd * 100, 'USD', { decimals: 0 })}
                </dd>
              </div>
            </dl>
            <p className="mt-4 text-xs text-ink-400">
              Naira amounts are estimates at a preview rate. The exact amount is shown before you
              pay.
            </p>
            <Link to={`/signup?strategy=${s.slug}`} className="mt-6 block">
              <Button className="w-full">Subscribe to {s.name}</Button>
            </Link>
            <p className="mt-3 text-center text-xs text-ink-400">
              Your money stays in your own broker account.
            </p>
          </div>
          <div className="mt-4">
            <RiskWarning compact />
          </div>
        </aside>
      </div>
    </div>
  );
}

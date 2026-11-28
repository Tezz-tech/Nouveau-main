import { Link } from 'react-router-dom';
import Sparkline from '../ui/Sparkline.jsx';
import PnlBadge from '../ui/PnlBadge.jsx';
import RiskMeter from '../ui/RiskMeter.jsx';
import { downsample } from '../../data/strategies.js';
import { formatPct, formatMoney } from '../../lib/format.js';

/** Marketplace / showcase card. Return is never shown without its worst case beside it. */
export default function StrategyCard({ strategy: s }) {
  const monthly = s.plans.find((p) => p.interval === 'monthly');
  return (
    <Link
      to={`/strategies/${s.slug}`}
      className="group flex h-full flex-col gap-4 rounded-lg border border-navy-700 bg-navy-900 p-6 transition duration-base ease-out hover:border-gold-500/50"
    >
      <header>
        <div className="flex items-start justify-between gap-3">
          <h3 className="font-display text-xl text-ink-100">{s.name}</h3>
          <span className="shrink-0 text-xs text-ink-400">{s.markets.slice(0, 2).join(' · ')}</span>
        </div>
        <p className="mt-1 text-sm text-ink-400">{s.tagline}</p>
      </header>

      <Sparkline
        points={downsample(s.equity, 70)}
        height={64}
        tone={s.stats.last12MonthsReturnPct >= 0 ? 'gold' : 'loss'}
        label={`${s.name} historical equity curve, last 24 months`}
      />

      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <dt className="text-xs text-ink-400">Last 12 months</dt>
          <dd className="mt-1">
            <PnlBadge value={s.stats.last12MonthsReturnPct}>
              {formatPct(s.stats.last12MonthsReturnPct, { signed: true })}
            </PnlBadge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-400">Biggest drop</dt>
          <dd className="mt-1 tabular-nums text-ink-100">{formatPct(-s.stats.maxDrawdownPct)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-400">Copiers</dt>
          <dd className="mt-1 tabular-nums text-ink-100">{s.copiers.toLocaleString('en')}</dd>
        </div>
      </dl>

      <RiskMeter level={s.riskLevel} />

      <footer className="mt-auto flex items-center justify-between border-t border-navy-700 pt-4 text-xs text-ink-400">
        <span>
          From{' '}
          <span className="tabular-nums text-ink-100">
            {formatMoney(monthly.priceUsdCents, 'USD', { decimals: 0 })}
          </span>
          /month
        </span>
        <span>Past results only</span>
      </footer>
    </Link>
  );
}

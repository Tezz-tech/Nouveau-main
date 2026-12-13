import { Link } from 'react-router-dom';
import logo from '../../assets/brand/logo-mark-128.webp';
import Button from '../ui/Button.jsx';
import Sparkline from '../ui/Sparkline.jsx';
import PnlBadge from '../ui/PnlBadge.jsx';
import SampleDataNotice from '../ui/SampleDataNotice.jsx';
import { downsample } from '../../data/strategies.js';
import { useShowcase } from '../../lib/showcase.js';
import { formatPct } from '../../lib/format.js';

export default function Hero() {
  const { strategies } = useShowcase();
  const s = strategies.find((x) => x.slug === 'gold-steady') ?? strategies[0];
  return (
    <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-14 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
      <div>
        {/* Logo reveal: a left-to-right wipe, once. */}
        <img
          src={logo}
          alt=""
          width="56"
          height="56"
          decoding="async"
          className="nv-wipe h-14 w-14 object-contain"
        />
        <p className="mt-8 text-sm uppercase tracking-widest text-gold-500">
          Nouveau Capital · AI strategy copy trading
        </p>
        <h1 className="mt-4 text-4xl leading-[1.1] text-ink-100 sm:text-5xl lg:text-6xl">
          Strategies run by AI, copied to your own broker account.
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-400">
          Pick a strategy, link your MetaTrader account, and Nouveau copies its trades to you in
          real time. Your money never leaves your broker, and you can stop at any moment.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/signup">
            <Button size="lg">Get started</Button>
          </Link>
          <Link to="/strategies">
            <Button size="lg" variant="secondary">
              See the strategies
            </Button>
          </Link>
        </div>
        <p className="mt-6 max-w-md text-xs text-ink-400">
          Trading involves a high risk of loss. Results shown are historical and do not predict
          future performance.
        </p>
      </div>

      <figure className="rounded-xl border border-navy-700 bg-navy-900 p-6 sm:p-8">
        <figcaption className="flex items-start justify-between gap-4">
          <div>
            <p className="font-display text-xl text-ink-100">{s.name}</p>
            <p className="mt-1 text-xs text-ink-400">Historical equity, last 24 months</p>
          </div>
          <PnlBadge value={s.stats.last12MonthsReturnPct}>
            {formatPct(s.stats.last12MonthsReturnPct, { signed: true })} in 12 months
          </PnlBadge>
        </figcaption>
        <div className="mt-6 border-y border-navy-700/70 py-4">
          <Sparkline
            points={downsample(s.equity, 90)}
            height={200}
            tone="gold"
            draw
            label="Historical equity curve for Gold Steady"
          />
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-4 text-sm">
          {[
            ['Biggest drop', formatPct(-s.stats.maxDrawdownPct)],
            ['Worst month', formatPct(s.stats.worstMonth.pct)],
            ['Winning months', `${Math.round(s.stats.profitableMonthsPct)}%`],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-ink-400">{k}</dt>
              <dd className="mt-1 tabular-nums text-ink-100">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-5">
          <SampleDataNotice />
        </div>
      </figure>
    </section>
  );
}

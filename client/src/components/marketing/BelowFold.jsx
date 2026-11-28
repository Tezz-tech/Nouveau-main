import { Link } from 'react-router-dom';
import HowItWorksStory from './HowItWorksStory.jsx';
import StrategyCard from './StrategyCard.jsx';
import TwoPaths from './TwoPaths.jsx';
import TrustSection from './TrustSection.jsx';
import RiskSection from './RiskSection.jsx';
import PricingPreview from './PricingPreview.jsx';
import FaqList from './FaqList.jsx';
import Reveal from '../ui/Reveal.jsx';
import Button from '../ui/Button.jsx';
import StatTile from '../ui/StatTile.jsx';
import RiskWarning from '../ui/RiskWarning.jsx';
import SampleDataNotice from '../ui/SampleDataNotice.jsx';
import { getStrategies } from '../../data/strategies.js';
import { formatMoney } from '../../lib/format.js';

/** Everything on the landing page below the hero. Loaded as its own chunk, on approach. */
export default function BelowFold() {
  const strategies = getStrategies();
  const minBalance = Math.min(...strategies.map((s) => s.minBalanceUsd));
  return (
    <>
      <HowItWorksStory />

      <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-8" aria-labelledby="strategies-title">
        <Reveal>
          <p className="text-sm uppercase tracking-widest text-gold-500">Strategies</p>
          <h2 id="strategies-title" className="mt-3 max-w-2xl text-3xl text-ink-100 sm:text-4xl">
            Each strategy has one job, and a published worst case.
          </h2>
        </Reveal>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <StatTile
            label="Strategies"
            value={strategies.length}
            format={(n) => String(Math.round(n))}
          />
          <StatTile
            label="Months of history shown"
            value={24}
            format={(n) => String(Math.round(n))}
          />
          <StatTile
            label="Lowest starting balance"
            value={minBalance}
            format={(n) => formatMoney(Math.round(n) * 100, 'USD', { decimals: 0 })}
          />
        </div>
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          {strategies.map((s, i) => (
            <Reveal key={s.slug} delay={(i % 2) * 0.06}>
              <StrategyCard strategy={s} />
            </Reveal>
          ))}
        </div>
        <div className="mt-4">
          <SampleDataNotice />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Link to="/strategies">
            <Button variant="secondary">Compare all strategies</Button>
          </Link>
          <RiskWarning compact />
        </div>
      </section>

      <TwoPaths />
      <TrustSection />
      <RiskSection />
      <PricingPreview />

      <section className="mx-auto max-w-3xl px-4 py-20 sm:px-8" aria-labelledby="faq-title">
        <Reveal>
          <h2 id="faq-title" className="text-3xl text-ink-100 sm:text-4xl">
            Questions people ask first
          </h2>
        </Reveal>
        <div className="mt-8">
          <FaqList limit={5} />
        </div>
        <Link
          to="/faq"
          className="mt-6 inline-block text-sm text-gold-400 underline underline-offset-4"
        >
          All questions
        </Link>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-8 sm:px-8">
        <Reveal className="rounded-xl border border-gold-500/40 bg-navy-900 px-6 py-14 text-center sm:px-12">
          <h2 className="mx-auto max-w-2xl text-3xl text-ink-100 sm:text-4xl">
            Start with your own account and a strategy you understand.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-ink-400">
            It takes a few minutes. You can pause or disconnect at any time.
          </p>
          <div className="mt-8">
            <Link to="/signup">
              <Button size="lg">Get started</Button>
            </Link>
          </div>
          <div className="mx-auto mt-6 max-w-lg">
            <RiskWarning compact />
          </div>
        </Reveal>
      </section>
    </>
  );
}

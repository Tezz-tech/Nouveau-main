import { Link } from 'react-router-dom';
import Reveal from '../ui/Reveal.jsx';
import Button from '../ui/Button.jsx';
import FeeExample from './FeeExample.jsx';

const COSTS = [
  [
    'A subscription per strategy',
    'Monthly or quarterly. Quarterly costs less than three single months.',
  ],
  [
    'A performance fee',
    'A share of the net profit a strategy makes on your account, charged only on new highs. Nothing on losing months.',
  ],
  [
    'Nothing else from Nouveau',
    'Your broker charges its own spreads and commissions. We show every amount before you pay.',
  ],
];

export default function PricingPreview() {
  return (
    <section
      className="border-t border-navy-700 bg-navy-900/40 py-20"
      aria-labelledby="pricing-title"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-8">
        <Reveal>
          <p className="text-sm uppercase tracking-widest text-gold-500">Pricing</p>
          <h2 id="pricing-title" className="mt-3 max-w-2xl text-3xl text-ink-100 sm:text-4xl">
            Simple, and you pay more only when you earn more.
          </h2>
        </Reveal>
        <ul className="mt-10 grid gap-6 md:grid-cols-3">
          {COSTS.map(([t, b], i) => (
            <Reveal
              as="li"
              key={t}
              delay={i * 0.06}
              className="rounded-lg border border-navy-700 bg-navy-900 p-6"
            >
              <h3 className="font-sans text-base font-medium text-ink-100">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">{b}</p>
            </Reveal>
          ))}
        </ul>
        <Reveal className="mt-10">
          <h3 className="mb-3 font-sans text-sm font-medium text-ink-100">
            Example with a 25% performance fee (illustrative figures)
          </h3>
          <FeeExample />
        </Reveal>
        <div className="mt-8">
          <Link to="/pricing">
            <Button variant="secondary">See all prices</Button>
          </Link>
        </div>
      </div>
    </section>
  );
}

import { Link } from 'react-router-dom';
import Reveal from '../ui/Reveal.jsx';
import Button from '../ui/Button.jsx';
import PnlBadge from '../ui/PnlBadge.jsx';
import StatusPill from '../ui/StatusPill.jsx';
import { AutopilotIllustration, ProIllustration } from '../illustrations/index.jsx';

const AUTOPILOT = [
  'Plain language, no jargon without an explanation',
  'Tell us your goal and amount; we recommend a strategy',
  'See in naira what a bad month could look like',
  'Pause or stop in one tap',
];

/** One example per outcome, so the card shows that losing calls are published too. */
function PredictionSample() {
  return (
    <div className="space-y-3" aria-label="Example predictions with their results">
      {[
        { sym: 'XAUUSD', side: 'Buy', tf: 'H4', result: 'Take profit 1 hit', v: 1.4, tone: 'ok' },
        { sym: 'EURUSD', side: 'Sell', tf: 'H1', result: 'Stop loss hit', v: -1, tone: 'error' },
      ].map((p) => (
        <div
          key={p.sym}
          className="flex items-center justify-between gap-3 rounded-md border border-navy-700 bg-navy-800/60 px-4 py-3 text-sm"
        >
          <div className="flex items-center gap-3">
            <span className="text-ink-100">{p.sym}</span>
            <span className="text-ink-400">
              {p.side} · {p.tf}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <StatusPill tone={p.tone}>{p.result}</StatusPill>
            <PnlBadge value={p.v}>
              {p.v > 0 ? '+' : '−'}
              {Math.abs(p.v)}R
            </PnlBadge>
          </div>
        </div>
      ))}
      <p className="text-xs text-ink-400">
        Sample predictions. Every call is graded by the platform, including the ones that lose. Not
        financial advice.
      </p>
    </div>
  );
}

export default function TwoPaths() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:px-8" aria-labelledby="paths-title">
      <Reveal>
        <p className="text-sm uppercase tracking-widest text-gold-500">Two ways to use Nouveau</p>
        <h2 id="paths-title" className="mt-3 max-w-xl text-3xl text-ink-100 sm:text-4xl">
          Tell us how you want to use it.
        </h2>
      </Reveal>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <Reveal className="flex flex-col rounded-xl border border-navy-700 bg-navy-900 p-8">
          <div className="mx-auto w-full max-w-[220px]">
            <AutopilotIllustration />
          </div>
          <h3 className="mt-6 text-2xl text-ink-100">Nouveau Autopilot</h3>
          <p className="mt-2 text-ink-400">
            For people who want Nouveau to trade for them. No trading knowledge needed.
          </p>
          <ul className="mt-5 space-y-2 text-sm text-ink-400">
            {AUTOPILOT.map((t) => (
              <li key={t} className="flex gap-3">
                <span aria-hidden="true" className="mt-2 h-1 w-3 shrink-0 bg-gold-500" />
                {t}
              </li>
            ))}
          </ul>
          <Link to="/signup?type=non_trader" className="mt-8">
            <Button variant="primary">I want Nouveau to trade for me</Button>
          </Link>
        </Reveal>

        <Reveal
          delay={0.08}
          className="flex flex-col rounded-xl border border-navy-700 bg-navy-900 p-8"
        >
          <div className="mx-auto w-full max-w-[220px]">
            <ProIllustration />
          </div>
          <h3 className="mt-6 text-2xl text-ink-100">Nouveau Pro</h3>
          <p className="mt-2 text-ink-400">
            For traders. Copy strategies, and get AI market predictions with a public, auto-graded
            record.
          </p>
          <div className="mt-5">
            <PredictionSample />
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link to="/signup?type=trader">
              <Button variant="secondary">I trade myself</Button>
            </Link>
            <Link
              to="/track-record/methodology"
              className="text-sm text-gold-400 underline underline-offset-4"
            >
              How predictions are graded
            </Link>
            <Link to="/track-record" className="text-sm text-gold-400 underline underline-offset-4">
              See the public track record
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

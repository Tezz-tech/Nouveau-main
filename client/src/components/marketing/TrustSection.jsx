import Reveal from '../ui/Reveal.jsx';
import { TrustDiagram } from '../illustrations/index.jsx';
import { Shield, Link as LinkIcon, Pause, Info } from '../ui/icons.jsx';

const POINTS = [
  [
    Shield,
    'Your funds stay with your broker',
    'Money sits in an account in your own name. Nouveau never receives it and cannot withdraw it.',
  ],
  [
    LinkIcon,
    'We only place copied trades',
    'The connection exists to copy a strategy’s trades onto your account, scaled to your balance.',
  ],
  [
    Pause,
    'Stop whenever you like',
    'Pause copying or disconnect in one tap. You also set a maximum loss at which copying stops on its own.',
  ],
  [
    Info,
    'Every cost shown up front',
    'Subscription and performance fee are displayed before you pay. No hidden charges.',
  ],
];

export default function TrustSection() {
  return (
    <section
      className="border-y border-navy-700 bg-navy-900/40 py-20"
      aria-labelledby="trust-title"
    >
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-8 lg:grid-cols-2">
        <Reveal>
          <p className="text-sm uppercase tracking-widest text-gold-500">
            Your money, your account
          </p>
          <h2 id="trust-title" className="mt-3 text-3xl text-ink-100 sm:text-4xl">
            Your money never leaves your broker.
          </h2>
          <div className="mt-8 max-w-sm">
            <TrustDiagram />
          </div>
        </Reveal>
        <ul className="space-y-6">
          {POINTS.map(([Icon, title, body], i) => (
            <Reveal as="li" key={title} delay={i * 0.06} className="flex gap-4">
              <span className="mt-1 text-gold-500">
                <Icon size={22} />
              </span>
              <div>
                <h3 className="font-sans text-base font-medium text-ink-100">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">{body}</p>
              </div>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

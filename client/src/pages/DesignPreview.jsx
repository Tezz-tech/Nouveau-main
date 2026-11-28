import { useEffect, useMemo, useState } from 'react';
import Button from '../components/ui/Button.jsx';
import PnlBadge from '../components/ui/PnlBadge.jsx';
import StatusPill from '../components/ui/StatusPill.jsx';
import Sparkline from '../components/ui/Sparkline.jsx';
import RiskMeter from '../components/ui/RiskMeter.jsx';
import RiskWarning from '../components/ui/RiskWarning.jsx';
import StatTile from '../components/ui/StatTile.jsx';
import { Sun, Moon, Shield, Link, Pulse, Pause, Info, ArrowUp } from '../components/ui/icons.jsx';
import { formatMoney, formatPct } from '../lib/format.js';
import { contrastRatio, parseChannels, AA_TEXT } from '../lib/contrast.js';
import logo from '../assets/brand/logo-mark.png';

/** Deterministic pseudo-random series so the preview looks the same on every load. */
function series(seed, n, drift) {
  let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5;
  let v = 100;
  return Array.from({ length: n }, () => (v += rnd() * 3 + drift));
}

const SWATCHES = [
  ['navy-950', 'App background'],
  ['navy-900', 'Cards'],
  ['navy-800', 'Raised, inputs'],
  ['navy-700', 'Borders'],
  ['navy-500', 'Muted UI, chart grid'],
  ['gold-500', 'Primary accent'],
  ['gold-400', 'Hover, highlights'],
  ['gold-300', 'Focus ring, glows'],
  ['ink-100', 'Primary text'],
  ['ink-400', 'Secondary text'],
  ['profit', 'Gains'],
  ['loss', 'Losses'],
];

function readVar(name) {
  return parseChannels(getComputedStyle(document.documentElement).getPropertyValue(`--${name}`));
}

function Swatch({ name, role, theme }) {
  // Recompute when the theme flips.
  const ratio = useMemo(() => {
    void theme;
    const bg = name.startsWith('navy') ? 'ink-100' : 'navy-900';
    const rgb = readVar(name);
    return contrastRatio(rgb, readVar(bg));
  }, [name, theme]);
  const rgb = useMemo(() => {
    void theme;
    return readVar(name).join(' ');
  }, [name, theme]);
  return (
    <div className="overflow-hidden rounded-lg border border-navy-700 bg-navy-900">
      <div className="h-16" style={{ background: `rgb(${rgb})` }} />
      <div className="p-3 text-xs">
        <p className="font-medium text-ink-100">--{name}</p>
        <p className="text-ink-400">{role}</p>
        <p className="mt-1 tabular-nums text-ink-400">
          {ratio.toFixed(1)}:1 {ratio >= AA_TEXT ? 'AA' : 'decor only'}
        </p>
      </div>
    </div>
  );
}

function Section({ title, note, children }) {
  return (
    <section className="border-t border-navy-700 py-12">
      <div className="mb-8 max-w-2xl">
        <h2 className="font-display text-2xl text-ink-100">{title}</h2>
        {note && <p className="mt-2 text-sm text-ink-400">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function StrategyCard({ name, tagline, risk, ret, dd, copiers, seed, drift }) {
  const pts = useMemo(() => series(seed, 48, drift), [seed, drift]);
  return (
    <article className="flex flex-col gap-4 rounded-lg border border-navy-700 bg-navy-900 p-6 transition duration-base ease-out hover:border-gold-500/40">
      <header>
        <h3 className="font-display text-xl text-ink-100">{name}</h3>
        <p className="mt-1 text-sm text-ink-400">{tagline}</p>
      </header>
      <Sparkline points={pts} height={56} draw label={`${name} equity curve, historical`} />
      <dl className="grid grid-cols-3 gap-4 text-sm">
        <div>
          <dt className="text-xs text-ink-400">12-month return</dt>
          <dd className="mt-1">
            <PnlBadge value={ret}>{formatPct(ret, { signed: true })}</PnlBadge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-400">Biggest drop</dt>
          <dd className="mt-1 tabular-nums text-ink-100">{formatPct(-dd)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-400">Copiers</dt>
          <dd className="mt-1 tabular-nums text-ink-100">{copiers}</dd>
        </div>
      </dl>
      <RiskMeter level={risk} />
      <p className="text-xs text-ink-400">Historical, not a promise of future results.</p>
    </article>
  );
}

function PredictionCard() {
  return (
    <article className="rounded-lg border border-navy-700 bg-navy-900 p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-medium text-ink-100">XAUUSD</span>
          <PnlBadge value={1}>Buy</PnlBadge>
          <span className="text-xs text-ink-400">H4</span>
        </div>
        <StatusPill tone="pending">Triggered</StatusPill>
      </header>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        {[
          ['Entry zone', '2,318.0 – 2,321.5'],
          ['Stop loss', '2,309.2'],
          ['Take profit 1', '2,334.0'],
          ['Take profit 2', '2,348.5'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-400">{k}</dt>
            <dd className="mt-1 tabular-nums text-ink-100">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-6 flex items-center gap-4">
        <div
          className="h-1 flex-1 rounded-full bg-navy-700"
          role="img"
          aria-label="Model confidence 72 out of 100"
        >
          <div className="h-1 rounded-full bg-gold-500" style={{ width: '72%' }} />
        </div>
        <span className="text-xs tabular-nums text-ink-400">Model confidence 72</span>
      </div>
      <p className="mt-4 text-xs text-ink-400">
        Not financial advice. Trading involves risk. Confidence is the model&apos;s own score, not a
        probability of profit.
      </p>
    </article>
  );
}

export default function DesignPreview() {
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => delete document.documentElement.dataset.theme;
  }, [theme]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 sm:px-8">
      <header className="flex items-center justify-between py-8">
        <div className="flex items-center gap-3">
          <img src={logo} alt="" width="40" height="40" className="h-10 w-10 object-contain" />
          <span className="font-display text-2xl text-ink-100">Nouveau</span>
          <span className="rounded-full border border-navy-700 px-3 py-1 text-xs text-ink-400">
            Design preview
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          {theme === 'dark' ? 'Light' : 'Dark'}
        </Button>
      </header>

      <div className="max-w-3xl py-12">
        <p className="text-sm uppercase tracking-widest text-gold-500">
          Private banking, trading-terminal data
        </p>
        <h1 className="mt-4 font-display text-5xl leading-tight text-ink-100 sm:text-6xl">
          Your money stays in your own broker account.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-ink-400">
          Nouveau copies AI-run strategies to the account you already own. You can pause or
          disconnect at any time.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button>Choose a strategy</Button>
          <Button variant="secondary">How it works</Button>
        </div>
        <div className="mt-8">
          <RiskWarning compact />
        </div>
      </div>

      <Section
        title="Colour"
        note="Layered navy with gold used sparingly. Gold is sampled from the logo (#c89a4c). Ratios are measured live against the text or card colour for the active theme."
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
          {SWATCHES.map(([name, role]) => (
            <Swatch key={name} name={name} role={role} theme={theme} />
          ))}
        </div>
      </Section>

      <Section
        title="Type"
        note="Fraunces for headlines, Inter for interface text, tabular figures for every number so columns align."
      >
        <div className="grid gap-8 md:grid-cols-2">
          <div className="space-y-3">
            <p className="font-display text-5xl text-ink-100">Display 48</p>
            <p className="font-display text-3xl text-ink-100">Heading 30</p>
            <p className="font-display text-xl text-ink-100">Heading 20</p>
            <p className="text-base text-ink-100">
              Body 16. Plain language first, jargon explained on tap.
            </p>
            <p className="text-sm text-ink-400">Secondary 14. Supporting detail and captions.</p>
            <p className="text-xs uppercase tracking-wider text-ink-400">Label 12</p>
          </div>
          <div className="rounded-lg border border-navy-700 bg-navy-900 p-6">
            <p className="text-xs uppercase tracking-wider text-ink-400">Tabular figures</p>
            <table className="mt-4 w-full text-right text-lg tabular-nums text-ink-100">
              <tbody>
                {[1204350, 98760, 4120].map((n) => (
                  <tr key={n}>
                    <td className="py-1 text-left text-sm text-ink-400">Balance</td>
                    <td>{formatMoney(n * 100, 'NGN')}</td>
                    <td className="pl-6">{formatMoney(Math.round(n / 1.5), 'USD')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section title="Components">
        <div className="grid gap-12">
          <div>
            <h3 className="mb-4 text-sm text-ink-400">Buttons: one gold primary per view</h3>
            <div className="flex flex-wrap items-center gap-3">
              <Button>Subscribe</Button>
              <Button variant="secondary">Compare</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger">Stop and disconnect</Button>
              <Button disabled>Disabled</Button>
              <Button loading>Linking</Button>
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">
              Status and P&amp;L: colour never works alone
            </h3>
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill tone="live">Nouveau is trading for you</StatusPill>
              <StatusPill tone="pending">Linking account</StatusPill>
              <StatusPill tone="paused">Paused</StatusPill>
              <StatusPill tone="error">Disconnected</StatusPill>
              <PnlBadge value={3250}>{formatMoney(325000, 'NGN', { signed: true })}</PnlBadge>
              <PnlBadge value={-1200}>{formatMoney(-120000, 'NGN', { signed: true })}</PnlBadge>
              <PnlBadge value={0}>{formatMoney(0, 'NGN')}</PnlBadge>
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">Stat tiles with count-up</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatTile
                label="Your money"
                value={1204350}
                format={(n) => formatMoney(Math.round(n) * 100, 'NGN')}
                hint={
                  <PnlBadge value={1}>
                    {formatMoney(4820000, 'NGN', { signed: true })} this month
                  </PnlBadge>
                }
              />
              <StatTile
                label="Max drawdown"
                value={8.4}
                format={(n) => formatPct(n)}
                hint="Biggest peak-to-trough drop"
              />
              <StatTile
                label="Active strategies"
                value={2}
                format={(n) => String(Math.round(n))}
                hint="Last trade 14 minutes ago"
              />
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">
              Strategy cards (the equity line draws itself)
            </h3>
            <div className="grid gap-4 md:grid-cols-3">
              <StrategyCard
                name="Gold Steady"
                tagline="Low-risk gold, small positions"
                risk={2}
                ret={14.2}
                dd={4.1}
                copiers="1,204"
                seed={7}
                drift={0.45}
              />
              <StrategyCard
                name="FX Trend"
                tagline="Major pairs, follows momentum"
                risk={4}
                ret={31.6}
                dd={13.8}
                copiers="612"
                seed={21}
                drift={0.7}
              />
              <StrategyCard
                name="Index Swing"
                tagline="Indices, a few trades a week"
                risk={3}
                ret={-2.3}
                dd={9.6}
                copiers="298"
                seed={99}
                drift={-0.05}
              />
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">
              Pro mode only: prediction card (also shows losing calls)
            </h3>
            <PredictionCard />
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">Icons and trust row</h3>
            <div className="flex flex-wrap gap-6 text-ink-400">
              {[
                [Shield, 'Funds stay with your broker'],
                [Link, 'Disconnect any time'],
                [Pulse, 'Live trade feed'],
                [Pause, 'Pause in one tap'],
                [Info, 'Fees shown before you pay'],
                [ArrowUp, 'Historical results only'],
              ].map(([Icon, label]) => (
                <span key={label} className="inline-flex items-center gap-2 text-sm">
                  <Icon size={20} className="text-gold-500" />
                  {label}
                </span>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm text-ink-400">Input</h3>
            <label className="block max-w-sm">
              <span className="text-sm text-ink-100">Email</span>
              <input
                type="email"
                placeholder="you@example.com"
                className="mt-2 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-4 text-ink-100 placeholder:text-ink-400 transition duration-fast focus:border-gold-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-300"
              />
            </label>
          </div>
        </div>
      </Section>

      <footer className="border-t border-navy-700 pt-8">
        <RiskWarning />
      </footer>
    </div>
  );
}

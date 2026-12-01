import { useShowcase } from '../../lib/showcase.js';
import { formatPct } from '../../lib/format.js';
import { ArrowUp, ArrowDown } from '../ui/icons.jsx';

function Item({ name, t, hidden }) {
  const up = t.pnlPct >= 0;
  return (
    <li
      aria-hidden={hidden || undefined}
      className="flex items-center gap-3 whitespace-nowrap px-6 text-sm"
    >
      <span className="text-ink-400">{name}</span>
      <span className="text-ink-100">{t.symbol}</span>
      <span className="text-ink-400">{t.side === 'buy' ? 'Buy' : 'Sell'} closed</span>
      <span
        className={`inline-flex items-center gap-1 tabular-nums ${up ? 'text-profit' : 'text-loss'}`}
      >
        {up ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
        {formatPct(t.pnlPct, { signed: true, decimals: 2 })}
      </span>
    </li>
  );
}

/** Recent closed trades scrolling past. Losses are included. Static and scrollable under reduced motion. */
export default function TradeTicker() {
  const { strategies, sample } = useShowcase();
  const items = strategies.flatMap((s) =>
    s.recentTrades.slice(0, 6).map((t) => ({ name: s.name, t })),
  );
  // Interleave strategies so the strip reads as a mix.
  items.sort((a, b) => (a.t.closedAt % 97) - (b.t.closedAt % 97));
  return (
    <section
      aria-label={sample ? 'Sample recent closed trades' : 'Recent closed trades'}
      className="border-y border-navy-700 bg-navy-900/50 py-3"
    >
      <div className="overflow-x-auto motion-reduce:overflow-x-auto [scrollbar-width:none]">
        <ul className="nv-marquee">
          {items.map((x, i) => (
            <Item key={`a${i}`} {...x} />
          ))}
          {items.map((x, i) => (
            <Item key={`b${i}`} {...x} hidden />
          ))}
        </ul>
      </div>
      <p className="mx-auto mt-2 max-w-6xl px-4 text-xs text-ink-400 sm:px-8">
        {sample
          ? 'Sample trades, shown with wins and losses. Not real results.'
          : 'Real closed trades from the strategies, wins and losses, shown after a delay. Past results do not predict future ones.'}
      </p>
    </section>
  );
}

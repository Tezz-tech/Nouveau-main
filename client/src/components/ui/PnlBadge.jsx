import { ArrowUp, ArrowDown } from './icons.jsx';

/**
 * Profit/loss badge. Colour is never the only signal: every state carries an arrow and a sign,
 * so it reads for colour-blind users and in greyscale.
 * @param {{value: number, children: import('react').ReactNode}} props `value` only decides the tone
 */
export default function PnlBadge({ value, children, className = '' }) {
  const up = value > 0;
  const down = value < 0;
  const tone = up
    ? 'text-profit bg-profit/10'
    : down
      ? 'text-loss bg-loss/10'
      : 'text-ink-400 bg-navy-800';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium tabular-nums ${tone} ${className}`}
    >
      {up && <ArrowUp size={14} />}
      {down && <ArrowDown size={14} />}
      <span>{children}</span>
      <span className="sr-only">{up ? 'gain' : down ? 'loss' : 'no change'}</span>
    </span>
  );
}

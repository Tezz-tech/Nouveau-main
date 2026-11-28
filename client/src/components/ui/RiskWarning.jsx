import { Info } from './icons.jsx';

/** Shown on every surface that displays performance. Wording is reviewed; keep it central. */
export default function RiskWarning({ compact = false }) {
  return (
    <p className="flex gap-2 text-xs leading-relaxed text-ink-400">
      <Info size={16} className="mt-0.5 shrink-0" />
      <span>
        {compact
          ? 'Past performance does not predict future results. You can lose money.'
          : 'Trading forex and CFDs involves a high risk of losing money. Past performance does not predict future results. Only trade with money you can afford to lose. Your funds stay in your own broker account.'}
      </span>
    </p>
  );
}

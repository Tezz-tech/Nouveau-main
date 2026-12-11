import { RISK_PRESETS, expectations, presetFor, presetRisk } from '@nouveau/shared/experience';
import { useExperienceMode } from '../../lib/me.js';
import { formatMoney } from '../../lib/format.js';
import Term from './Term.jsx';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 focus:border-gold-500 focus:outline-none';
const PRESET_TEXT = {
  careful: ['Careful', 'Smaller trades. Smaller swings, slower growth.'],
  balanced: ['Balanced', "The strategy's normal size."],
  bold: ['Bold', 'Bigger trades. Bigger swings, in both directions.'],
};

/** What this setting would have meant in the strategy's worst stretch, in the person's own money. */
export function RiskPreview({ strategy, risk, amountMinor, currency }) {
  const ratio =
    (risk.multiplier ?? strategy.recommendedMultiplier.default) /
    strategy.recommendedMultiplier.default;
  const e = expectations(strategy, amountMinor, ratio);
  if (e.worstMonth == null) return null;
  return (
    <p
      className="rounded-md border border-navy-700 bg-navy-800 p-3 text-sm text-ink-400"
      aria-live="polite"
    >
      With {formatMoney(amountMinor, currency)} at this setting, the strategy&apos;s worst month in
      its history would have cost about{' '}
      <span className="text-ink-100">{formatMoney(Math.abs(e.worstMonth), currency)}</span>
      {e.biggestDrop != null && (
        <>
          , and its biggest fall from a peak about{' '}
          <span className="text-ink-100">{formatMoney(Math.abs(e.biggestDrop), currency)}</span>
        </>
      )}
      . That is history, not a forecast, and a future bad month can be worse.
    </p>
  );
}

/**
 * Risk settings. Autopilot gets a three-position slider (Careful, Balanced, Bold) that maps to
 * real settings behind the scenes; Pro gets the individual controls.
 * @param {{strategy: object, value: object, onChange: (v: object) => void, amountMinor?: number, currency?: string}} props
 */
export default function RiskEditor({ strategy, value, onChange, amountMinor, currency = 'USD' }) {
  const mode = useExperienceMode();
  const { min, max } = strategy.recommendedMultiplier;
  const current = presetFor(strategy, value.multiplier ?? strategy.recommendedMultiplier.default);

  if (mode === 'autopilot')
    return (
      <div className="space-y-4">
        <div role="radiogroup" aria-label="How much risk" className="grid grid-cols-3 gap-2">
          {RISK_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={current === p}
              onClick={() => onChange({ ...value, ...presetRisk(strategy, p) })}
              className={`min-h-16 rounded-lg border p-3 text-left ${current === p ? 'border-gold-500 bg-gold-500/10' : 'border-navy-700 hover:border-gold-500/40'}`}
            >
              <span className="block text-sm text-ink-100">{PRESET_TEXT[p][0]}</span>
              <span className="mt-1 hidden text-xs text-ink-400 sm:block">{PRESET_TEXT[p][1]}</span>
            </button>
          ))}
        </div>
        <p className="text-sm text-ink-400 sm:hidden">{PRESET_TEXT[current][1]}</p>
        {amountMinor != null && (
          <RiskPreview
            strategy={strategy}
            risk={value}
            amountMinor={amountMinor}
            currency={currency}
          />
        )}
      </div>
    );

  const set = (k, v) => onChange({ ...value, [k]: v });
  const symbols = value.symbolFilter ?? [];
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm text-ink-400">
          <Term id="multiplier" /> ({min} to {max})
          <input
            type="number"
            step="0.05"
            min={min}
            max={max}
            value={value.multiplier ?? ''}
            onChange={(e) => set('multiplier', Number(e.target.value))}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Max <Term id="drawdown" /> % (pauses copying)
          <input
            type="number"
            min="1"
            max="40"
            value={value.maxDrawdownPct ?? ''}
            onChange={(e) =>
              set('maxDrawdownPct', e.target.value === '' ? undefined : Number(e.target.value))
            }
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Max risk per trade %
          <input
            type="number"
            step="0.1"
            min="0.1"
            max="50"
            value={value.maxRiskPerTradePct ?? ''}
            onChange={(e) =>
              set('maxRiskPerTradePct', e.target.value === '' ? undefined : Number(e.target.value))
            }
            className={field}
          />
        </label>
      </div>
      <fieldset>
        <legend className="text-sm text-ink-400">
          Only copy these markets (none ticked = all)
        </legend>
        <div className="mt-2 flex flex-wrap gap-3">
          {strategy.markets.map((m) => (
            <label key={m} className="flex min-h-9 items-center gap-2 text-sm text-ink-100">
              <input
                type="checkbox"
                checked={symbols.includes(m)}
                onChange={(e) =>
                  set(
                    'symbolFilter',
                    e.target.checked ? [...symbols, m] : symbols.filter((x) => x !== m),
                  )
                }
                className="h-4 w-4 accent-[rgb(var(--gold-500))]"
              />
              {m}
            </label>
          ))}
        </div>
      </fieldset>
      {amountMinor != null && (
        <RiskPreview
          strategy={strategy}
          risk={value}
          amountMinor={amountMinor}
          currency={currency}
        />
      )}
    </div>
  );
}

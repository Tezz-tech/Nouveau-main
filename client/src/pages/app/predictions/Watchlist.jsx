import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, put } from '../../../lib/api.js';
import Button from '../../../components/ui/Button.jsx';
import { PredictionNote } from '../../../components/app/predictions.jsx';

const field =
  'mt-1 min-h-10 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-sm text-ink-100 focus:border-gold-500 focus:outline-none';

/** Symbols to watch, live prices, and what to be told about them. */
export default function Watchlist() {
  const qc = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ['pred', 'status'],
    queryFn: () => get('/predictions/status'),
  });
  const { data: saved } = useQuery({
    queryKey: ['pred', 'watchlist'],
    queryFn: () => get('/predictions/watchlist'),
  });
  // Edits are kept here until saved; until then the saved values are shown.
  const [draftSymbols, setSymbols] = useState(null);
  const [draftAlerts, setAlerts] = useState(null);
  const symbols = draftSymbols ?? saved?.symbols;
  const alerts = draftAlerts ?? saved?.alerts;
  const watching = (symbols ?? []).join(',');
  const { data: prices } = useQuery({
    queryKey: ['pred', 'prices', watching],
    queryFn: () => get(`/predictions/prices?symbols=${watching}`),
    enabled: Boolean(watching),
    refetchInterval: 15_000,
  });
  const save = useMutation({
    mutationFn: () => put('/predictions/watchlist', { symbols, alerts }),
    onSuccess: (d) => {
      qc.setQueryData(['pred', 'watchlist'], d);
      setSymbols(null);
      setAlerts(null);
    },
  });
  if (!status || !symbols || !alerts) return <p className="text-ink-400">Loading…</p>;
  const toggle = (s) =>
    setSymbols(symbols.includes(s) ? symbols.filter((x) => x !== s) : [...symbols, s]);
  const setA = (k, v) => setAlerts({ ...alerts, [k]: v });

  return (
    <div className="space-y-6">
      <Link to="/app/predictions" className="text-sm text-ink-400 hover:text-ink-100">
        ← Predictions
      </Link>
      <h1 className="text-3xl text-ink-100">Watchlist and alerts</h1>
      <section className="rounded-xl border border-navy-700 bg-navy-900 p-5">
        <h2 className="font-display text-lg text-ink-100">Symbols</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {status.symbols.map((s) => (
            <li
              key={s}
              className="flex items-center justify-between gap-3 rounded-lg border border-navy-700 p-3"
            >
              <label className="flex min-h-9 items-center gap-3 text-sm text-ink-100">
                <input
                  type="checkbox"
                  checked={symbols.includes(s)}
                  onChange={() => toggle(s)}
                  className="h-5 w-5 accent-[rgb(var(--gold-500))]"
                />
                {s}
              </label>
              <span className="tabular-nums text-sm text-ink-400">
                {symbols.includes(s) && prices?.prices?.[s]
                  ? prices.prices[s].price.toLocaleString('en', { maximumFractionDigits: 5 })
                  : ''}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-3 rounded-xl border border-navy-700 bg-navy-900 p-5 text-sm">
        <h2 className="font-display text-lg text-ink-100">Tell me about</h2>
        <label className="flex items-center gap-3 text-ink-100">
          <input
            type="checkbox"
            checked={alerts.newPredictions}
            onChange={(e) => setA('newPredictions', e.target.checked)}
            className="h-5 w-5 accent-[rgb(var(--gold-500))]"
          />{' '}
          New predictions on these symbols
        </label>
        <label className="flex items-center gap-3 text-ink-100">
          <input
            type="checkbox"
            checked={alerts.statusChanges}
            onChange={(e) => setA('statusChanges', e.target.checked)}
            className="h-5 w-5 accent-[rgb(var(--gold-500))]"
          />{' '}
          When a prediction triggers, hits a target or is stopped out
        </label>
        <label className="flex items-center gap-3 text-ink-100">
          <input
            type="checkbox"
            checked={alerts.email}
            onChange={(e) => setA('email', e.target.checked)}
            className="h-5 w-5 accent-[rgb(var(--gold-500))]"
          />{' '}
          Also email me
        </label>
        <label className="block text-ink-400">
          Only when model confidence is at least
          <input
            type="number"
            min="0"
            max="100"
            value={alerts.minConfidence}
            onChange={(e) => setA('minConfidence', Number(e.target.value))}
            className={`${field} w-32`}
          />
        </label>
        <p className="text-xs text-ink-400">
          Alerts need live access. Without it you will not receive them.
        </p>
      </section>
      {save.error && (
        <p role="alert" className="text-sm text-loss">
          {save.error.message}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        {save.isSuccess && <span className="text-sm text-profit">Saved</span>}
      </div>
      <PredictionNote />
    </div>
  );
}

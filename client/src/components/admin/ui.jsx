import { useState } from 'react';
import Button from '../ui/Button.jsx';

export const field =
  'mt-1 min-h-10 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-sm text-ink-100 focus:border-gold-500 focus:outline-none';

export function PageHeader({ title, children, hint }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl text-ink-100">{title}</h1>
        {hint && <p className="mt-1 max-w-2xl text-sm text-ink-400">{hint}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </header>
  );
}

export const Panel = ({ title, children, className = '' }) => (
  <section className={`rounded-xl border border-navy-700 bg-navy-900 p-5 ${className}`}>
    {title && <h2 className="mb-3 font-display text-lg text-ink-100">{title}</h2>}
    {children}
  </section>
);

/**
 * A plain table. `columns` are `{key, label, render?, align?}`; rows are objects. Scrolls sideways
 * on small screens rather than hiding columns an admin needs.
 */
export function DataTable({ columns, rows, empty = 'Nothing to show.', onRow, rowKey = 'id' }) {
  if (!rows?.length)
    return (
      <p className="rounded-lg border border-dashed border-navy-700 p-5 text-sm text-ink-400">
        {empty}
      </p>
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-navy-700 bg-navy-900">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wider text-ink-400">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`px-4 py-3 ${c.align === 'right' ? 'text-right' : ''}`}>
                {c.label || <span className="sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r[rowKey]}
              onClick={onRow ? () => onRow(r) : undefined}
              className={`border-t border-navy-700 ${onRow ? 'cursor-pointer hover:bg-navy-800' : ''}`}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`px-4 py-3 text-ink-100 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}
                >
                  {c.render ? c.render(r) : (r[c.key] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const when = (d) =>
  d
    ? new Date(d).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

export function Tag({ children, tone = 'plain' }) {
  const tones = {
    plain: 'border-navy-700 text-ink-400',
    good: 'border-profit/50 text-profit',
    bad: 'border-loss/50 text-loss',
    warn: 'border-gold-500/50 text-gold-400',
  };
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * A confirmation that makes you type something. Used for anything hard to undo, like a kill
 * switch: you must type the exact name before the button works. Always asks for a reason.
 */
export function TypedConfirm({ prompt, expected, action, onDone, onCancel, danger = true, extra }) {
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  const ok = typed === expected && reason.trim().length >= 5;
  async function go() {
    setState({ busy: true, error: '' });
    try {
      await action({ confirm: typed, reason: reason.trim() });
      onDone?.();
    } catch (e) {
      setState({ busy: false, error: e.message });
    }
  }
  return (
    <div
      role="alertdialog"
      aria-label={prompt}
      className="space-y-3 rounded-lg border border-loss/40 bg-navy-800 p-4 text-sm"
    >
      <p className="text-ink-100">{prompt}</p>
      {extra}
      <label className="block text-ink-400">
        Type <strong className="text-ink-100">{expected}</strong> to confirm
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={field}
          autoComplete="off"
        />
      </label>
      <label className="block text-ink-400">
        Reason (kept in the audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
      </label>
      {state.error && (
        <p role="alert" className="text-loss">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={danger ? 'danger' : 'primary'}
          disabled={!ok}
          loading={state.busy}
          onClick={go}
        >
          Confirm
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A small confirmation with just a reason. */
export function ReasonConfirm({ prompt, action, onDone, onCancel, label = 'Confirm' }) {
  const [reason, setReason] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  async function go() {
    setState({ busy: true, error: '' });
    try {
      await action(reason.trim());
      onDone?.();
    } catch (e) {
      setState({ busy: false, error: e.details?.[0]?.message ?? e.message });
    }
  }
  return (
    <div
      role="alertdialog"
      aria-label={prompt}
      className="space-y-3 rounded-lg border border-navy-700 bg-navy-800 p-4 text-sm"
    >
      <p className="text-ink-100">{prompt}</p>
      <label className="block text-ink-400">
        Reason (kept in the audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
      </label>
      {state.error && (
        <p role="alert" className="text-loss">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={reason.trim().length < 5} loading={state.busy} onClick={go}>
          {label}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

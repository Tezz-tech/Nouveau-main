import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import CryptoPanel from '../../components/CryptoPanel.jsx';
import { COIN_LABEL } from '../../lib/coins.js';
import { formatMoney } from '../../lib/format.js';
import { useExperienceMode } from '../../lib/me.js';

const TONE = { due: 'pending', paid: 'ok', waived: 'paused', no_fee: 'paused' };
const LABEL = { due: 'Due', paid: 'Paid', waived: 'Waived', no_fee: 'No fee' };
const when = (d) =>
  new Date(d).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
const day = (d) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** One line of the working: a label and a figure, with sign and colour never relying on colour alone. */
function Row({ label, value, strong, tone }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-ink-400">{label}</dt>
      <dd
        className={`tabular-nums ${strong ? 'text-lg text-ink-100' : 'text-ink-100'} ${tone === 'loss' ? 'text-loss' : ''} ${tone === 'profit' ? 'text-profit' : ''}`}
      >
        {value}
      </dd>
    </div>
  );
}

/** A full, plain breakdown of one performance-fee statement, and the ways to pay it. */
export default function FeeStatement() {
  const { id } = useParams();
  const qc = useQueryClient();
  const mode = useExperienceMode();
  const [coin, setCoin] = useState('');
  const [crypto, setCrypto] = useState(null);
  const { data: st, error } = useQuery({
    queryKey: ['fee', id],
    queryFn: () => get(`/fees/${id}`).then((d) => d.statement),
  });
  const { data: billing } = useQuery({
    queryKey: ['billing'],
    queryFn: () => get('/billing/summary'),
  });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['fee', id] });
    qc.invalidateQueries({ queryKey: ['fees'] });
    qc.invalidateQueries({ queryKey: ['subs'] });
  };
  useSocketEvent('payment:updated', refresh);
  useSocketEvent('subscription:updated', refresh);

  const saved = useMutation({
    mutationFn: () => post(`/fees/${id}/pay-saved`),
    onSuccess: refresh,
  });
  const start = useMutation({
    mutationFn: (body) => post(`/fees/${id}/checkout`, body),
    onSuccess: ({ payment }) => {
      if (payment.provider === 'paystack') window.location.assign(payment.checkoutUrl);
      else setCrypto(payment);
    },
  });

  if (error)
    return (
      <p role="alert" className="text-loss">
        {error.message}
      </p>
    );
  if (!st || !billing) return <p className="text-ink-400">Loading…</p>;

  const c = st.currency;
  const strategy = strategies.find((s) => s.id === st.strategy);
  const chosen = coin || billing.payCurrencies[0];
  const hasCard = billing.methods.some((m) => m.isDefault && m.reusable);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link to="/app/billing" className="text-sm text-ink-400 hover:text-ink-100">
        ← Billing
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl text-ink-100">
            Performance fee, {st.period.replace('-final', '')}
            {st.final ? ' (final)' : ''}
          </h1>
          <p className="mt-1 text-ink-400">
            {strategy?.name ?? 'Strategy'} · {day(st.periodStart)} to {day(st.periodEnd)}
          </p>
        </div>
        <StatusPill tone={TONE[st.status]}>{LABEL[st.status]}</StatusPill>
      </header>

      {mode === 'autopilot' && (
        <p className="rounded-xl border border-gold-500/40 bg-navy-900 p-5 text-ink-100">
          {st.periodNet > 0 && st.feeBase > 0
            ? `Nouveau made you ${formatMoney(st.periodNet, c)} this period. The fee is ${st.feePct}% of the part above your previous best, which is ${formatMoney(st.amountDue, c)}.`
            : st.periodNet < 0
              ? `This period lost ${formatMoney(Math.abs(st.periodNet), c)}, so there is no fee.`
              : 'There is no fee for this period.'}
        </p>
      )}

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">How this was worked out</h2>
        <ul className="mt-3 space-y-2 text-sm text-ink-400">
          {st.explanation.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <dl className="mt-5 divide-y divide-navy-700 border-t border-navy-700">
          <Row
            label="Net realised profit this period"
            value={formatMoney(st.periodNet, c, { signed: true })}
            tone={st.periodNet < 0 ? 'loss' : 'profit'}
          />
          <Row label="Total since you started" value={formatMoney(st.cumulativeAfter, c)} />
          <Row label="Previous peak (high-water mark)" value={formatMoney(st.hwmBefore, c)} />
          <Row label="Profit above the previous peak" value={formatMoney(st.feeBase, c)} />
          <Row label="Fee rate" value={`${st.feePct}%`} />
          <Row label="New peak" value={formatMoney(st.hwmAfter, c)} />
          {st.adjusted && <Row label="Calculated fee" value={formatMoney(st.fee, c)} />}
          <Row label="Amount due" value={formatMoney(st.amountDue, c)} strong />
        </dl>
        {st.adjusted && (
          <p className="mt-3 text-sm text-ink-400">Adjusted by Nouveau: {st.adjustmentReason}</p>
        )}
        {st.status === 'waived' && (
          <p className="mt-3 text-sm text-ink-400">Waived by Nouveau: {st.waivedReason}</p>
        )}
        <p className="mt-4 text-xs text-ink-400">
          Only profit from closed trades counts. Trades still open, and their floating profit or
          loss, are never charged. If you think a statement is wrong, contact support with this
          page.
        </p>
      </section>

      {st.status === 'due' && (
        <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl text-ink-100">Pay this fee</h2>
            <p className="text-sm text-ink-400">Due {day(st.dueAt)}</p>
          </div>
          {st.pausedAt && (
            <p role="alert" className="text-sm text-loss">
              Copying for this strategy is paused until this is paid. It restarts by itself.
            </p>
          )}
          {crypto ? (
            <CryptoPanel initial={crypto} />
          ) : (
            <>
              {st.charge ? (
                <p className="text-sm text-ink-400">
                  By card this is {formatMoney(st.charge.kobo, 'NGN')} (at ₦
                  {st.charge.usdNgnRate.toLocaleString()} per $1). In crypto it is{' '}
                  {formatMoney(st.charge.usdCents, 'USD')} worth.
                </p>
              ) : (
                <p role="alert" className="text-sm text-loss">
                  We cannot show the price in naira or dollars yet. Support has been told.
                </p>
              )}
              <div className="flex flex-wrap items-end gap-3">
                {hasCard && (
                  <Button loading={saved.isPending} onClick={() => saved.mutate()}>
                    Pay with saved card
                  </Button>
                )}
                <Button
                  variant={hasCard ? 'secondary' : 'primary'}
                  loading={start.isPending && start.variables?.provider === 'paystack'}
                  onClick={() => start.mutate({ provider: 'paystack' })}
                >
                  Pay by card
                </Button>
                <label className="text-sm text-ink-400">
                  <span className="sr-only">Crypto coin</span>
                  <select
                    value={chosen}
                    onChange={(e) => setCoin(e.target.value)}
                    className="min-h-11 rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100"
                  >
                    {billing.payCurrencies.map((x) => (
                      <option key={x} value={x}>
                        {COIN_LABEL[x] ?? x.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  variant="secondary"
                  loading={start.isPending && start.variables?.provider === 'nowpayments'}
                  onClick={() => start.mutate({ provider: 'nowpayments', payCurrency: chosen })}
                >
                  Pay with crypto
                </Button>
              </div>
              {(saved.error || start.error) && (
                <p role="alert" className="text-sm text-loss">
                  {(saved.error ?? start.error).message}
                </p>
              )}
            </>
          )}
        </section>
      )}
      {st.status === 'paid' && st.paidAt && (
        <p role="status" className="text-sm text-profit">
          ✓ Paid on {day(st.paidAt)}. Thank you.
        </p>
      )}

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Trades in this statement</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Closed trades billed on this statement</caption>
            <thead className="text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className="py-2 pr-4">Closed</th>
                <th className="pr-4">Trade</th>
                <th className="pr-4 text-right">Profit</th>
                <th className="pr-4 text-right">Swap</th>
                <th className="pr-4 text-right">Commission</th>
                <th className="text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {st.lines.map((l) => (
                <tr key={l.externalId} className="border-t border-navy-700">
                  <td className="py-3 pr-4 text-ink-100">
                    {when(l.closeTime)}
                    {l.late && <span className="block text-xs text-ink-400">Reached us late</span>}
                  </td>
                  <td className="pr-4 text-ink-400">
                    {l.symbol} {l.side} {l.volume}
                  </td>
                  <td className="pr-4 text-right tabular-nums text-ink-100">
                    {formatMoney(l.profit, c, { signed: true })}
                  </td>
                  <td className="pr-4 text-right tabular-nums text-ink-400">
                    {formatMoney(l.swap, c, { signed: true })}
                  </td>
                  <td className="pr-4 text-right tabular-nums text-ink-400">
                    {formatMoney(l.commission, c, { signed: true })}
                  </td>
                  <td
                    className={`text-right tabular-nums ${l.net < 0 ? 'text-loss' : 'text-profit'}`}
                  >
                    {l.net < 0 ? '▼' : '▲'} {formatMoney(l.net, c, { signed: true })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

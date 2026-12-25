import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, del } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import { formatMoney } from '../../lib/format.js';

const TONE = {
  active: 'live',
  pending_payment: 'pending',
  past_due: 'error',
  paused: 'paused',
  cancelled: 'paused',
  expired: 'paused',
};
const PAYMENT_TONE = {
  succeeded: 'ok',
  pending: 'pending',
  initialized: 'pending',
  failed: 'error',
  expired: 'paused',
  refunded: 'paused',
};
const day = (d) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function Subscriptions({ onChange }) {
  const { data: subs = [] } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['subs'] });
    onChange();
  };
  useSocketEvent('subscription:updated', refresh);
  const autoRenew = useMutation({
    mutationFn: ({ id, enabled }) => post(`/subscriptions/${id}/auto-renew`, { enabled }),
    onSuccess: refresh,
  });
  const paySaved = useMutation({
    mutationFn: (id) => post(`/billing/subscriptions/${id}/pay-saved`),
    onSuccess: refresh,
  });
  const name = (id) => strategies.find((s) => s.id === id)?.name ?? 'Strategy';
  const current = subs.filter((s) => !['cancelled', 'expired'].includes(s.status));

  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Subscriptions</h2>
      {!current.length && (
        <p className="mt-3 text-sm text-ink-400">
          Nothing yet. Connect an account and pick a strategy to begin.
        </p>
      )}
      <ul className="mt-3 space-y-3">
        {current.map((s) => {
          const needsPayment =
            s.status === 'pending_payment' ||
            s.status === 'past_due' ||
            (s.status === 'paused' && s.pauseReason === 'unpaid_fee' && s.pausedFor !== 'fee');
          return (
            <li key={s.id} className="rounded-lg border border-navy-700 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-ink-100">
                    {name(s.strategy)} <span className="text-ink-400">· {s.plan}</span>
                  </p>
                  {s.currentPeriodEnd && (
                    <p className="text-xs text-ink-400">
                      {s.autoRenew ? 'Renews' : 'Ends'} {day(s.currentPeriodEnd)}
                    </p>
                  )}
                </div>
                <StatusPill tone={TONE[s.status]}>{s.status.replace('_', ' ')}</StatusPill>
              </div>
              {s.status === 'past_due' && (
                <p role="alert" className="mt-3 text-loss">
                  Payment is overdue. Copying will pause soon unless you pay.
                </p>
              )}
              {s.status === 'paused' && s.pausedFor === 'fee' && (
                <p role="alert" className="mt-3 text-loss">
                  Copying is paused because a performance fee is unpaid. Pay it below and copying
                  restarts by itself.
                </p>
              )}
              {s.status === 'paused' && s.pauseReason === 'unpaid_fee' && s.pausedFor !== 'fee' && (
                <p role="alert" className="mt-3 text-loss">
                  Copying is paused because payment is overdue. Pay and it restarts by itself.
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {needsPayment && s.status !== 'pending_payment' && (
                  <Button
                    size="sm"
                    loading={paySaved.isPending && paySaved.variables === s.id}
                    onClick={() => paySaved.mutate(s.id)}
                  >
                    Pay with saved card
                  </Button>
                )}
                {(needsPayment || s.status === 'active') && (
                  <Link to={`/app/billing/checkout/${s.id}`}>
                    <Button size="sm" variant={needsPayment ? 'secondary' : 'ghost'}>
                      {s.status === 'pending_payment'
                        ? 'Pay to start'
                        : s.status === 'active'
                          ? 'Pay early'
                          : 'Pay another way'}
                    </Button>
                  </Link>
                )}
                {s.status !== 'pending_payment' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => autoRenew.mutate({ id: s.id, enabled: !s.autoRenew })}
                  >
                    {s.autoRenew ? 'Turn off auto-renew' : 'Turn on auto-renew'}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {(paySaved.error || autoRenew.error) && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {(paySaved.error ?? autoRenew.error).message}
        </p>
      )}
    </section>
  );
}

const FEE_TONE = { due: 'pending', paid: 'ok', waived: 'paused', no_fee: 'paused' };

function Fees() {
  const qc = useQueryClient();
  const { data: fees = [] } = useQuery({
    queryKey: ['fees'],
    queryFn: () => get('/fees').then((d) => d.statements),
  });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  useSocketEvent('payment:updated', () => qc.invalidateQueries({ queryKey: ['fees'] }));
  const name = (id) => strategies.find((s) => s.id === id)?.name ?? 'Strategy';
  const owing = fees.filter((f) => f.status === 'due');

  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Performance fees</h2>
      <p className="mt-1 text-sm text-ink-400">
        A share of the profit a strategy makes on your account, only on closed trades and only above
        your previous peak. Losses are never charged, and you never pay twice for the same profit.
      </p>
      {owing.length > 0 && (
        <p role="status" className="mt-3 text-sm text-gold-500">
          {owing.length === 1 ? 'You have a fee to pay.' : `You have ${owing.length} fees to pay.`}
        </p>
      )}
      {!fees.length ? (
        <p className="mt-3 text-sm text-ink-400">
          No statements yet. The first one arrives after the end of the month in which a strategy
          closes a trade for you.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Your performance-fee statements, newest first</caption>
            <thead className="text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className="py-2 pr-4">Period</th>
                <th className="pr-4">Strategy</th>
                <th className="pr-4 text-right">Net profit</th>
                <th className="pr-4 text-right">Fee</th>
                <th className="pr-4">Status</th>
                <th>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {fees.map((f) => (
                <tr key={f.id} className="border-t border-navy-700">
                  <td className="py-3 pr-4 text-ink-100">
                    {f.period.replace('-final', ' (final)')}
                  </td>
                  <td className="pr-4 text-ink-400">{name(f.strategy)}</td>
                  <td className="pr-4 text-right tabular-nums text-ink-100">
                    {f.periodNet < 0 ? '▼ ' : f.periodNet > 0 ? '▲ ' : ''}
                    {formatMoney(f.periodNet, f.currency, { signed: true })}
                  </td>
                  <td className="pr-4 text-right tabular-nums text-ink-100">
                    {formatMoney(f.amountDue || 0, f.currency)}
                  </td>
                  <td className="pr-4">
                    <StatusPill tone={FEE_TONE[f.status]}>{f.status.replace('_', ' ')}</StatusPill>
                  </td>
                  <td>
                    <Link to={`/app/billing/fees/${f.id}`} className="text-gold-500 underline">
                      {f.status === 'due' ? 'Pay' : 'View'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function Billing() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['billing'], queryFn: () => get('/billing/summary') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['billing'] });
  useSocketEvent('payment:updated', refresh);
  const remove = useMutation({
    mutationFn: (id) => del(`/billing/methods/${id}`),
    onSuccess: refresh,
  });
  const makeDefault = useMutation({
    mutationFn: (id) => post(`/billing/methods/${id}/default`),
    onSuccess: refresh,
  });

  return (
    <div className="space-y-6">
      <h1 className="text-3xl text-ink-100">Billing</h1>
      <Subscriptions onChange={refresh} />
      <Fees />

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Saved cards</h2>
        {!data?.methods.length ? (
          <p className="mt-3 text-sm text-ink-400">
            No saved card. Pay once by card and we keep it for renewals.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-navy-700">
            {data.methods.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <p className="text-ink-100">
                  <span className="capitalize">{m.brand}</span> ending {m.last4}
                  <span className="text-ink-400">
                    {' '}
                    · expires {m.expMonth}/{m.expYear}
                  </span>
                  {m.isDefault && <span className="ml-2 text-xs text-gold-500">Default</span>}
                </p>
                <div className="flex gap-2">
                  {!m.isDefault && (
                    <Button size="sm" variant="ghost" onClick={() => makeDefault.mutate(m.id)}>
                      Make default
                    </Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => remove.mutate(m.id)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Payment history</h2>
        {!data?.payments.length ? (
          <p className="mt-3 text-sm text-ink-400">No payments yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Your payments, newest first</caption>
              <thead className="text-xs uppercase tracking-wider text-ink-400">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="pr-4">For</th>
                  <th className="pr-4">Paid with</th>
                  <th className="pr-4 text-right">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id} className="border-t border-navy-700">
                    <td className="py-3 pr-4 text-ink-100">{day(p.paidAt ?? p.createdAt)}</td>
                    <td className="pr-4 text-ink-400">
                      {p.purpose === 'connection'
                        ? 'Account connection fee'
                        : p.kind === 'fee'
                          ? 'Performance fee'
                          : `${p.kind === 'initial' ? 'Start' : 'Renewal'} (${p.plan})`}
                    </td>
                    <td className="pr-4 text-ink-400">
                      {p.provider === 'paystack' ? 'Card' : 'Crypto'}
                    </td>
                    <td className="pr-4 text-right tabular-nums text-ink-100">
                      {formatMoney(p.amount, p.currency)}
                      {p.fxRate ? (
                        <span className="block text-xs text-ink-400">
                          at ₦{p.fxRate.toLocaleString()}/$
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <StatusPill tone={PAYMENT_TONE[p.status]}>{p.status}</StatusPill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';
import CryptoPanel from '../../components/CryptoPanel.jsx';
import { COIN_LABEL } from '../../lib/coins.js';
import { formatMoney } from '../../lib/format.js';

export default function Checkout() {
  const { subscriptionId } = useParams();
  const [method, setMethod] = useState('card');
  const [coin, setCoin] = useState('');
  const [crypto, setCrypto] = useState(null);

  const { data: subs } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const { data: strategies } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const { data: summary } = useQuery({
    queryKey: ['billing'],
    queryFn: () => get('/billing/summary'),
  });
  const start = useMutation({
    mutationFn: (body) => post('/billing/checkout', { subscriptionId, ...body }),
    onSuccess: ({ payment }) => {
      if (payment.provider === 'paystack') window.location.assign(payment.checkoutUrl);
      else setCrypto(payment);
    },
  });

  const sub = subs?.find((s) => s.id === subscriptionId);
  const strategy = strategies?.find((s) => s.id === sub?.strategy);
  const usd = strategy?.plans?.find((p) => p.interval === sub?.plan)?.priceUsdCents;
  if (!sub || !summary) return <p className="text-ink-400">Loading…</p>;
  const chosen = coin || summary.payCurrencies[0];
  const naira = usd && Math.round(usd * summary.usdNgnRate);

  if (crypto)
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-3xl text-ink-100">Pay with crypto</h1>
        <CryptoPanel initial={crypto} />
      </div>
    );

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/app/accounts" className="text-sm text-ink-400 hover:text-ink-100">
        ← Back
      </Link>
      <header>
        <h1 className="text-3xl text-ink-100">Start {strategy?.name ?? 'your strategy'}</h1>
        <p className="mt-2 text-ink-400">
          {sub.plan === 'quarterly' ? '3 months' : '1 month'} of copying
          {usd ? ` for ${formatMoney(usd, 'USD')}` : ''}. Your money stays in your own broker
          account.
        </p>
      </header>

      <fieldset className="space-y-3">
        <legend className="sr-only">How would you like to pay?</legend>
        {[
          [
            'card',
            'Pay by card',
            naira
              ? `${formatMoney(naira, 'NGN')} (at ₦${summary.usdNgnRate.toLocaleString()} per $1). We keep your card so renewals are automatic.`
              : 'Charged in naira. We keep your card so renewals are automatic.',
          ],
          [
            'crypto',
            'Pay with crypto',
            usd
              ? `${formatMoney(usd, 'USD')} worth. Crypto cannot renew by itself, so we email an invoice before each renewal.`
              : 'We email an invoice before each renewal.',
          ],
        ].map(([value, title, hint]) => (
          <label
            key={value}
            className={`block cursor-pointer rounded-xl border p-4 ${method === value ? 'border-gold-500 bg-navy-900' : 'border-navy-700'}`}
          >
            <input
              type="radio"
              name="method"
              value={value}
              checked={method === value}
              onChange={() => setMethod(value)}
              className="mr-3 accent-[rgb(var(--gold-500))]"
            />
            <span className="text-ink-100">{title}</span>
            <span className="mt-1 block pl-6 text-sm text-ink-400">{hint}</span>
          </label>
        ))}
      </fieldset>

      {method === 'crypto' && (
        <label className="block text-sm text-ink-400">
          Which coin?
          <select
            value={chosen}
            onChange={(e) => setCoin(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100"
          >
            {summary.payCurrencies.map((c) => (
              <option key={c} value={c}>
                {COIN_LABEL[c] ?? c.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      )}

      {start.error && (
        <p role="alert" className="text-sm text-loss">
          {start.error.message}
        </p>
      )}
      <Button
        size="lg"
        loading={start.isPending}
        onClick={() =>
          start.mutate(
            method === 'card'
              ? { provider: 'paystack' }
              : { provider: 'nowpayments', payCurrency: chosen },
          )
        }
      >
        {method === 'card' ? 'Continue to secure card payment' : 'Show payment address'}
      </Button>
      <p className="text-xs text-ink-400">
        You can cancel any time. Trading carries risk and past results do not guarantee future ones.
      </p>
    </div>
  );
}

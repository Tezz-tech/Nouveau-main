import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { presetRisk } from '@nouveau/shared/experience';
import { PLAN_DAYS } from '@nouveau/shared/payments';
import { get, post } from '../../lib/api.js';
import { useExperienceMode, useMe } from '../../lib/me.js';
import { formatMoney } from '../../lib/format.js';
import Button from '../ui/Button.jsx';
import RiskEditor from './RiskEditor.jsx';
import Disclosure from './Disclosure.jsx';
import Term from './Term.jsx';
import { RISK_FIT_TEXT, useRiskFit } from '../../lib/policy.js';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 focus:border-gold-500 focus:outline-none';

/**
 * Pick an account, a plan and a risk setting, see every cost, then go to payment. Nothing is
 * copied until the payment succeeds. Shared by the strategy page and the setup wizard.
 */
export default function StartStrategy({ strategy, defaultPreset = 'balanced' }) {
  const navigate = useNavigate();
  const mode = useExperienceMode();
  const { data: me } = useMe();
  const { data: accounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => get('/accounts').then((d) => d.accounts),
  });
  const { data: rate } = useQuery({
    queryKey: ['billing'],
    queryFn: () => get('/billing/summary'),
  });
  const fit = useRiskFit(strategy);
  const [accountId, setAccountId] = useState('');
  const [plan, setPlan] = useState('monthly');
  const [risk, setRisk] = useState(() => presetRisk(strategy, defaultPreset));

  const ready = (accounts ?? []).filter((a) => a.connectionState === 'connected');
  const account = ready.find((a) => a.id === accountId) ?? ready[0];
  const selected = strategy.plans.find((p) => p.interval === plan) ?? strategy.plans[0];
  const naira = rate && Math.round(selected.priceUsdCents * rate.usdNgnRate);

  const create = useMutation({
    mutationFn: () =>
      post('/subscriptions', {
        strategyId: strategy.id,
        tradingAccountId: account.id,
        plan: selected.interval,
        risk: Object.fromEntries(Object.entries(risk).filter(([, v]) => v !== undefined)),
      }),
    onSuccess: (d) => navigate(`/app/billing/checkout/${d.subscription.id}`),
  });

  if (!accounts) return <p className="text-ink-400">Loading…</p>;
  if (!ready.length)
    return (
      <div className="rounded-xl border border-gold-500/50 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Connect your broker account first</h2>
        <p className="mt-2 max-w-xl text-sm text-ink-400">
          {strategy.name} trades on your own <Term id="broker" /> account. We recommend a new Exness
          account. Connect it, then come back here.
        </p>
        <Link
          to="/app/accounts"
          className="mt-4 inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          Connect an account
        </Link>
      </div>
    );

  const needsDisclosure = create.error?.code === 'disclosure_required';
  return (
    <form
      className="space-y-6 rounded-xl border border-navy-700 bg-navy-900 p-6"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <h2 className="font-display text-xl text-ink-100">Start {strategy.name}</h2>
      {fit.warn && (
        <p role="note" className="rounded-md border border-gold-500/50 p-3 text-sm text-ink-100">
          {RISK_FIT_TEXT}
        </p>
      )}

      {ready.length > 1 && (
        <label className="block text-sm text-ink-400">
          Which account?
          <select
            value={account.id}
            onChange={(e) => setAccountId(e.target.value)}
            className={field}
          >
            {ready.map((a) => (
              <option key={a.id} value={a.id}>
                #{a.login} · {a.brokerName ?? a.server} · {formatMoney(a.balance, a.currency)}
              </option>
            ))}
          </select>
        </label>
      )}

      <fieldset>
        <legend className="text-sm text-ink-400">How long?</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {strategy.plans.map((p) => (
            <label
              key={p.interval}
              className={`cursor-pointer rounded-lg border p-4 ${plan === p.interval ? 'border-gold-500 bg-gold-500/10' : 'border-navy-700'}`}
            >
              <input
                type="radio"
                name="plan"
                value={p.interval}
                checked={plan === p.interval}
                onChange={() => setPlan(p.interval)}
                className="sr-only"
              />
              <span className="block text-ink-100">
                {p.interval === 'monthly' ? '1 month' : '3 months'}
              </span>
              <span className="mt-1 block text-sm tabular-nums text-ink-400">
                {formatMoney(p.priceUsdCents, 'USD')}
                {rate
                  ? ` (about ${formatMoney(Math.round(p.priceUsdCents * rate.usdNgnRate), 'NGN', { decimals: 0 })})`
                  : ''}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <p className="mb-2 text-sm text-ink-400">
          {mode === 'autopilot' ? 'How much risk are you comfortable with?' : 'Risk settings'}
        </p>
        <RiskEditor
          strategy={strategy}
          value={risk}
          onChange={setRisk}
          amountMinor={account.balance}
          currency={account.currency}
        />
      </div>

      <div className="rounded-lg border border-navy-700 bg-navy-800 p-4 text-sm">
        <p className="text-ink-100">What you pay</p>
        <ul className="mt-2 space-y-1 text-ink-400">
          <li>
            Now: {formatMoney(selected.priceUsdCents, 'USD')}
            {naira ? ` (about ${formatMoney(naira, 'NGN', { decimals: 0 })} by card)` : ''} for{' '}
            {plan === 'monthly' ? 'one month' : 'three months'}.
          </li>
          <li>
            Works for: {PLAN_DAYS[plan]} days, from the day you pay until{' '}
            {new Date(Date.now() + PLAN_DAYS[plan] * 86_400_000).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}
            . It then renews on its own unless you turn renewal off, and you can stop at any time.
          </li>
          <li>
            Later: a <Term id="performance_fee" /> of {strategy.performanceFeePct}% of the profit
            this strategy makes for you, only on closed trades and only above your previous best. If
            it makes no profit, you pay no fee.
          </li>
        </ul>
      </div>

      {needsDisclosure && me && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-loss">
            {create.error.message}
          </p>
          <Disclosure
            version={me.disclosures.risk.current}
            onAccepted={() => create.reset()}
            cta="Accept and continue"
          />
        </div>
      )}
      {create.error && !needsDisclosure && (
        <p role="alert" className="text-sm text-loss">
          {create.error.message} {create.error.details?.fix}
        </p>
      )}
      <Button type="submit" size="lg" loading={create.isPending} disabled={needsDisclosure}>
        Continue to payment
      </Button>
      <p className="text-xs text-ink-400">
        Nothing is copied until you pay. Your money stays in your broker account, and you can stop
        at any time. Trading carries risk and past results do not guarantee future ones.
      </p>
    </form>
  );
}

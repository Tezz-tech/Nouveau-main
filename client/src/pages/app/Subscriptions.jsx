import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, patch } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import { useExperienceMode } from '../../lib/me.js';
import Button from '../../components/ui/Button.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import RiskEditor from '../../components/app/RiskEditor.jsx';

const TONE = {
  active: 'live',
  pending_payment: 'pending',
  past_due: 'error',
  paused: 'paused',
  cancelled: 'paused',
  expired: 'paused',
};
const LABEL = {
  active: 'Running',
  pending_payment: 'Waiting for payment',
  past_due: 'Payment overdue',
  paused: 'Paused',
  cancelled: 'Stopped',
  expired: 'Ended',
};
const PAUSE_TEXT = {
  user: 'You paused it.',
  risk_limit: 'Your loss limit was reached, so copying paused.',
  account_disconnected: 'Your broker account disconnected.',
  unpaid_fee: 'A payment is overdue. Pay and it restarts by itself.',
  admin: 'Nouveau paused it.',
  kill_switch: 'Nouveau paused it for safety.',
};
const day = (d) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function Card({ sub, strategy, account }) {
  const qc = useQueryClient();
  const mode = useExperienceMode();
  const [editing, setEditing] = useState(false);
  const [risk, setRisk] = useState(sub.risk);
  const [confirm, setConfirm] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['subs'] });
  const act = useMutation({
    mutationFn: (action) => post(`/subscriptions/${sub.id}/${action}`),
    onSuccess: () => {
      setConfirm(false);
      refresh();
    },
  });
  const save = useMutation({
    mutationFn: () => {
      const { multiplier, maxDrawdownPct, maxRiskPerTradePct, symbolFilter } = risk;
      return patch(`/subscriptions/${sub.id}/risk`, {
        multiplier,
        ...(maxDrawdownPct != null && { maxDrawdownPct }),
        ...(maxRiskPerTradePct != null && { maxRiskPerTradePct }),
        symbolFilter: symbolFilter ?? [],
      });
    },
    onSuccess: () => {
      setEditing(false);
      refresh();
    },
  });
  const ended = ['cancelled', 'expired'].includes(sub.status);
  const owes =
    sub.status === 'pending_payment' ||
    sub.status === 'past_due' ||
    (sub.status === 'paused' && sub.pauseReason === 'unpaid_fee' && sub.pausedFor !== 'fee');

  return (
    <li className="rounded-xl border border-navy-700 bg-navy-900 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl text-ink-100">{strategy?.name ?? 'Strategy'}</h2>
          <p className="text-xs text-ink-400">
            {account ? `Account #${account.login} · ` : ''}
            {sub.plan === 'monthly' ? 'Monthly' : 'Quarterly'}
            {sub.currentPeriodEnd && !ended
              ? ` · ${sub.autoRenew ? 'renews' : 'ends'} ${day(sub.currentPeriodEnd)} (${Math.max(0, Math.ceil((new Date(sub.currentPeriodEnd) - Date.now()) / 86_400_000))} days left)`
              : ''}
          </p>
        </div>
        <StatusPill tone={TONE[sub.status]}>{LABEL[sub.status]}</StatusPill>
      </div>

      {sub.status === 'paused' && (
        <p className="mt-3 text-sm text-ink-400">
          {sub.pausedFor === 'fee'
            ? 'A performance fee is unpaid. Pay it and copying restarts by itself.'
            : PAUSE_TEXT[sub.pauseReason]}
        </p>
      )}

      {!ended && (
        <div className="mt-4 flex flex-wrap gap-2">
          {owes && (
            <Link to={`/app/billing/checkout/${sub.id}`}>
              <Button size="sm">
                {sub.status === 'pending_payment' ? 'Pay to start' : 'Pay now'}
              </Button>
            </Link>
          )}
          {sub.pausedFor === 'fee' && (
            <Link to="/app/billing">
              <Button size="sm">See the fee</Button>
            </Link>
          )}
          {['active', 'past_due'].includes(sub.status) && (
            <Button
              size="sm"
              variant="secondary"
              loading={act.isPending}
              onClick={() => act.mutate('pause')}
            >
              Pause
            </Button>
          )}
          {sub.status === 'paused' && ['user', 'risk_limit'].includes(sub.pauseReason) && (
            <Button size="sm" loading={act.isPending} onClick={() => act.mutate('resume')}>
              Resume
            </Button>
          )}
          {strategy && (
            <Button size="sm" variant="ghost" onClick={() => setEditing((e) => !e)}>
              {editing ? 'Close settings' : mode === 'autopilot' ? 'Change risk' : 'Risk settings'}
            </Button>
          )}
          <Button size="sm" variant="danger" onClick={() => setConfirm(true)}>
            Stop
          </Button>
        </div>
      )}

      {confirm && (
        <div
          role="alertdialog"
          aria-label="Stop this strategy"
          className="mt-4 rounded-lg border border-loss/40 p-4 text-sm"
        >
          <p className="max-w-lg text-ink-100">
            Copying stops now and you will not be refunded for the rest of this period.{' '}
            {strategy?.onPause === 'close_positions'
              ? 'Trades that are open will be closed.'
              : 'Trades that are open stay open on your broker account; you can close them yourself.'}{' '}
            A final performance fee statement may follow for profit already made.
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="danger"
              loading={act.isPending}
              onClick={() => act.mutate('cancel')}
            >
              Yes, stop
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </div>
        </div>
      )}

      {editing && strategy && (
        <div className="mt-4 space-y-4 border-t border-navy-700 pt-4">
          <RiskEditor
            strategy={strategy}
            value={risk}
            onChange={setRisk}
            amountMinor={account?.balance}
            currency={account?.currency}
          />
          {save.error && (
            <p role="alert" className="text-sm text-loss">
              {save.error.message}
            </p>
          )}
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      )}
      {act.error && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {act.error.message}
        </p>
      )}
    </li>
  );
}

export default function Subscriptions() {
  const qc = useQueryClient();
  useSocketEvent('subscription:updated', () => qc.invalidateQueries({ queryKey: ['subs'] }));
  const { data: subs, isLoading } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => get('/accounts').then((d) => d.accounts),
  });
  if (isLoading) return <p className="text-ink-400">Loading…</p>;
  const current = (subs ?? []).filter((s) => !['cancelled', 'expired'].includes(s.status));
  const past = (subs ?? []).filter((s) => ['cancelled', 'expired'].includes(s.status));
  const card = (s) => (
    <Card
      key={s.id}
      sub={s}
      strategy={strategies.find((x) => x.id === s.strategy)}
      account={accounts.find((a) => a.id === s.tradingAccount)}
    />
  );
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl text-ink-100">My strategies</h1>
        <Link to="/app/strategies" className="text-sm text-gold-400 underline underline-offset-2">
          Add another
        </Link>
      </header>
      {!current.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          You are not following a strategy yet.{' '}
          <Link to="/app/strategies" className="text-gold-400 underline">
            Browse strategies
          </Link>
          .
        </p>
      )}
      <ul className="space-y-4">{current.map(card)}</ul>
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-ink-400">History ({past.length})</summary>
          <ul className="mt-3 space-y-4">{past.map(card)}</ul>
        </details>
      )}
    </div>
  );
}

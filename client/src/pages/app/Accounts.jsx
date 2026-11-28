import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import { LinkAccountForm } from '../../components/app/LinkAccount.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import { formatMoney } from '../../lib/format.js';

const TONE = {
  connected: 'live',
  provisioning: 'pending',
  deploying: 'pending',
  disconnected: 'error',
  error: 'error',
};
const LABEL = {
  connected: 'Connected',
  provisioning: 'Setting up',
  deploying: 'Connecting',
  disconnected: 'Disconnected',
  error: 'Needs attention',
};

export default function Accounts() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => get('/accounts').then((d) => d.accounts),
  });
  useSocketEvent('account:updated', () => qc.invalidateQueries({ queryKey: ['accounts'] }));

  return (
    <div className="space-y-8">
      <h1 className="text-3xl text-ink-100">Your broker accounts</h1>

      {isLoading && <p className="text-ink-400">Loading…</p>}
      {data?.length === 0 && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-ink-400">
          No accounts yet. Link one below to start copying a strategy.
        </p>
      )}
      <ul className="grid gap-4 sm:grid-cols-2">
        {data?.map((a) => (
          <li key={a.id}>
            <Link
              to={`/app/accounts/${a.id}`}
              className="block rounded-lg border border-navy-700 bg-navy-900 p-5 transition hover:border-gold-500/50"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-ink-100">{a.brokerName ?? a.server}</p>
                  <p className="text-xs text-ink-400">
                    {a.platform.toUpperCase()} · #{a.login}
                  </p>
                </div>
                <StatusPill tone={TONE[a.connectionState]}>{LABEL[a.connectionState]}</StatusPill>
              </div>
              {a.connectionState === 'connected' && (
                <p className="mt-4 font-display text-2xl tabular-nums text-ink-100">
                  {formatMoney(a.balance, a.currency)}
                </p>
              )}
              {a.lastError && <p className="mt-3 text-sm text-loss">{a.lastError.message}</p>}
            </Link>
          </li>
        ))}
      </ul>

      <LinkAccountForm />
    </div>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import Button from '../../components/ui/Button.jsx';
import {
  DataTable,
  PageHeader,
  Panel,
  ReasonConfirm,
  Tag,
  field,
  when,
} from '../../components/admin/ui.jsx';

const FilterBar = ({ label, value, onChange, options }) => (
  <label className="text-sm text-ink-400">
    {label}
    <select value={value} onChange={(e) => onChange(e.target.value)} className={`${field} w-48`}>
      <option value="">All</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  </label>
);

export function Accounts() {
  const [state, setState] = useState('');
  const { data } = useQuery({
    queryKey: ['admin', 'accounts', state],
    queryFn: () => get(`/admin/accounts${state ? `?state=${state}` : ''}`),
  });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Broker accounts"
        hint="Customers' linked MetaTrader accounts. Passwords are never stored."
      />
      <FilterBar
        label="State"
        value={state}
        onChange={setState}
        options={['connected', 'disconnected', 'error', 'provisioning', 'deploying']}
      />
      <DataTable
        rows={data?.accounts}
        columns={[
          { key: 'user', label: 'Customer' },
          {
            key: 'login',
            label: 'Account',
            render: (a) => `${a.platform.toUpperCase()} #${a.login}`,
          },
          { key: 'server', label: 'Server' },
          {
            key: 'state',
            label: 'State',
            render: (a) => (
              <Tag tone={a.state === 'connected' ? 'good' : 'warn'}>
                {a.state}
                {a.error ? ` (${a.error})` : ''}
              </Tag>
            ),
          },
          { key: 'deployed', label: 'Deployed', render: (a) => (a.deployed ? 'yes' : 'no') },
          {
            key: 'equity',
            label: 'Equity',
            align: 'right',
            render: (a) => (a.currency ? formatMoney(a.equity, a.currency) : ''),
          },
          { key: 'lastSyncAt', label: 'Last sync', render: (a) => when(a.lastSyncAt) },
        ]}
      />
    </div>
  );
}

export function Subscriptions() {
  const [status, setStatus] = useState('');
  const { data } = useQuery({
    queryKey: ['admin', 'subs', status],
    queryFn: () => get(`/admin/subscriptions${status ? `?status=${status}` : ''}`),
  });
  return (
    <div className="space-y-4">
      <PageHeader title="Subscriptions" />
      <FilterBar
        label="Status"
        value={status}
        onChange={setStatus}
        options={['active', 'pending_payment', 'past_due', 'paused', 'cancelled', 'expired']}
      />
      <DataTable
        rows={data?.subscriptions}
        columns={[
          { key: 'user', label: 'Customer' },
          { key: 'strategy', label: 'Strategy' },
          { key: 'plan', label: 'Plan' },
          {
            key: 'status',
            label: 'Status',
            render: (s) => `${s.status}${s.pauseReason ? ` (${s.pauseReason})` : ''}`,
          },
          {
            key: 'currentPeriodEnd',
            label: 'Period ends',
            render: (s) => when(s.currentPeriodEnd),
          },
        ]}
      />
    </div>
  );
}

export function Payments() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const { data } = useQuery({
    queryKey: ['admin', 'payments', status],
    queryFn: () => get(`/admin/payments${status ? `?status=${status}` : ''}`),
  });
  const recheck = useMutation({
    mutationFn: (id) => post(`/admin/payments/${id}/recheck`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'payments'] }),
  });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Payments"
        hint="Asking the provider again settles a payment that is stuck, and is safe to repeat."
      />
      <FilterBar
        label="Status"
        value={status}
        onChange={setStatus}
        options={['pending', 'succeeded', 'failed', 'expired', 'refunded']}
      />
      <DataTable
        rows={data?.payments}
        columns={[
          { key: 'createdAt', label: 'Date', render: (p) => when(p.createdAt) },
          { key: 'purpose', label: 'For', render: (p) => p.purpose ?? p.kind },
          { key: 'provider', label: 'Provider' },
          {
            key: 'amount',
            label: 'Amount',
            align: 'right',
            render: (p) => (
              <span>
                {formatMoney(p.amount, p.currency)}
                {p.fxRate ? (
                  <span className="block text-xs text-ink-400">at ₦{p.fxRate}/$</span>
                ) : null}
              </span>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (p) => (
              <Tag
                tone={p.status === 'succeeded' ? 'good' : p.status === 'failed' ? 'bad' : 'plain'}
              >
                {p.status}
                {p.failureReason ? ` (${p.failureReason})` : ''}
              </Tag>
            ),
          },
          {
            key: 'act',
            label: '',
            render: (p) =>
              ['pending', 'initialized'].includes(p.status) && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={recheck.isPending && recheck.variables === p.id}
                  onClick={() => recheck.mutate(p.id)}
                >
                  Check again
                </Button>
              ),
          },
        ]}
      />
      {recheck.error && (
        <p role="alert" className="text-loss">
          {recheck.error.message}
        </p>
      )}
    </div>
  );
}

export function Fees() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('due');
  const [acting, setActing] = useState(null);
  const [amount, setAmount] = useState('');
  const { data } = useQuery({
    queryKey: ['admin', 'fees', status],
    queryFn: () => get(`/admin/fees${status ? `?status=${status}` : ''}`),
  });
  const done = () => {
    setActing(null);
    setAmount('');
    qc.invalidateQueries({ queryKey: ['admin', 'fees'] });
  };
  const run = useMutation({ mutationFn: () => post('/admin/fees/run'), onSuccess: done });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Performance fee statements"
        hint="Waiving or adjusting needs a reason, which is written to the audit log and shown to the customer."
      >
        <Button size="sm" variant="secondary" loading={run.isPending} onClick={() => run.mutate()}>
          Run the fee sweep now
        </Button>
      </PageHeader>
      <FilterBar
        label="Status"
        value={status}
        onChange={setStatus}
        options={['due', 'paid', 'waived', 'no_fee']}
      />
      {acting && (
        <Panel title={acting.kind === 'waive' ? 'Waive this statement' : 'Adjust the amount due'}>
          {acting.kind === 'adjust' && (
            <label className="mb-3 block text-sm text-ink-400">
              New amount in {acting.row.currency} (calculated fee{' '}
              {formatMoney(acting.row.fee, acting.row.currency)})
              <input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`${field} w-48`}
              />
            </label>
          )}
          <ReasonConfirm
            prompt={
              acting.kind === 'waive'
                ? 'The customer owes nothing for this period. The high-water mark is unchanged.'
                : 'Only the amount changes. The calculated fee stays on record.'
            }
            label={acting.kind === 'waive' ? 'Waive' : 'Adjust'}
            action={(reason) =>
              post(
                `/admin/fees/${acting.row.id}/${acting.kind}`,
                acting.kind === 'waive'
                  ? { reason }
                  : { reason, amount: Math.round(Number(amount) * 100) },
              )
            }
            onDone={done}
            onCancel={() => setActing(null)}
          />
        </Panel>
      )}
      <DataTable
        rows={data?.statements}
        columns={[
          { key: 'period', label: 'Period' },
          { key: 'user', label: 'Customer', render: (f) => f.user.slice(-6) },
          {
            key: 'periodNet',
            label: 'Net profit',
            align: 'right',
            render: (f) => formatMoney(f.periodNet, f.currency, { signed: true }),
          },
          {
            key: 'fee',
            label: 'Fee',
            align: 'right',
            render: (f) => formatMoney(f.fee, f.currency),
          },
          {
            key: 'amountDue',
            label: 'Due',
            align: 'right',
            render: (f) => formatMoney(f.amountDue, f.currency),
          },
          {
            key: 'status',
            label: 'Status',
            render: (f) => (
              <span>
                {f.status}
                {f.collectionNote ? (
                  <span className="block text-xs text-loss">{f.collectionNote}</span>
                ) : null}
              </span>
            ),
          },
          { key: 'dueAt', label: 'Due date', render: (f) => when(f.dueAt) },
          {
            key: 'act',
            label: '',
            render: (f) =>
              f.status === 'due' && (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setActing({ kind: 'adjust', row: f })}
                  >
                    Adjust
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setActing({ kind: 'waive', row: f })}
                  >
                    Waive
                  </Button>
                </span>
              ),
          },
        ]}
      />
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, setImpersonation } from '../../lib/api.js';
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

export function Users() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [mode, setMode] = useState('');
  const [kyc, setKyc] = useState('');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({
    page,
    limit: 25,
    ...(q && { q }),
    ...(mode && { mode }),
    ...(kyc && { kyc }),
  });
  const { data } = useQuery({
    queryKey: ['admin', 'users', qs.toString()],
    queryFn: () => get(`/admin/users?${qs}`),
  });
  return (
    <div>
      <PageHeader title="Users" />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <label className="text-sm text-ink-400 sm:col-span-2">
          Search name or email
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Mode
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setPage(1);
            }}
            className={field}
          >
            <option value="">All</option>
            <option value="autopilot">Autopilot</option>
            <option value="pro">Pro</option>
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Identity
          <select
            value={kyc}
            onChange={(e) => {
              setKyc(e.target.value);
              setPage(1);
            }}
            className={field}
          >
            <option value="">All</option>
            {['none', 'pending', 'verified', 'rejected'].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
      </div>
      <DataTable
        rows={data?.users}
        onRow={(u) => navigate(`/admin/users/${u.id}`)}
        empty="No users match."
        columns={[
          {
            key: 'name',
            label: 'Name',
            render: (u) => (
              <span>
                {u.name} {u.isSample && <Tag>Sample</Tag>}
                <span className="block text-xs text-ink-400">{u.email}</span>
              </span>
            ),
          },
          { key: 'country', label: 'Country' },
          { key: 'experienceMode', label: 'Mode' },
          {
            key: 'status',
            label: 'Status',
            render: (u) => <Tag tone={u.status === 'active' ? 'good' : 'bad'}>{u.status}</Tag>,
          },
          { key: 'kycStatus', label: 'Identity' },
          { key: 'createdAt', label: 'Joined', render: (u) => when(u.createdAt) },
        ]}
      />
      {data && (
        <div className="mt-4 flex items-center justify-between text-sm text-ink-400">
          <span>{data.total} users</span>
          <span className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page * 25 >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

const ACTION_LABEL = {
  hold: 'Hold',
  reduce: 'Reduce exposure',
  close: 'Close a position',
  pause_copying: 'Pause copying',
  contact_customer: 'Contact the customer',
};
const STATUS_TONE = { healthy: 'good', watch: 'plain', at_risk: 'bad' };

/** Live positions read from the broker, and a recommendation from the AI. Advice only: nothing is changed. */
function Positions({ id }) {
  const positions = useQuery({
    queryKey: ['admin', 'user', id, 'positions'],
    queryFn: () => get(`/admin/users/${id}/positions`),
    refetchInterval: 30_000,
  });
  const ask = useMutation({ mutationFn: () => post(`/admin/users/${id}/advice`) });
  const data = positions.data;
  const advice = ask.data?.advice;
  return (
    <Panel title="Open trades">
      {positions.error && <p className="text-loss">{positions.error.message}</p>}
      {!data && !positions.error && <p className="text-ink-400">Reading from the broker…</p>}
      {data && (
        <div className="space-y-4">
          {data.accounts.map((a) => (
            <p key={a.id} className="text-sm text-ink-100">
              {a.platform.toUpperCase()} #{a.login}: balance {formatMoney(a.balance, a.currency)},
              equity {formatMoney(a.equity, a.currency)} {!a.live && <Tag>last saved reading</Tag>}
            </p>
          ))}
          <DataTable
            rows={data.open}
            empty="No open trades."
            columns={[
              { key: 'symbol', label: 'Symbol' },
              { key: 'side', label: 'Side' },
              { key: 'volume', label: 'Lots', align: 'right' },
              { key: 'openPrice', label: 'Open price', align: 'right' },
              { key: 'openTime', label: 'Opened', render: (t) => when(t.openTime) },
              {
                key: 'net',
                label: 'Floating P&L',
                align: 'right',
                render: (t) => formatMoney(t.net, t.currency),
              },
            ]}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" loading={ask.isPending} onClick={() => ask.mutate()}>
              Ask ISI AI what to do
            </Button>
            <span className="text-xs text-ink-400">
              Advice only. It sees numbers, not the customer&apos;s name, and changes nothing.
            </span>
          </div>
          {ask.error && (
            <p role="alert" className="text-loss">
              {ask.error.message}
            </p>
          )}
          {advice && (
            <div className="rounded-lg border border-navy-700 p-4">
              <p className="flex items-center gap-2 text-sm font-medium text-ink-100">
                <Tag tone={STATUS_TONE[advice.status]}>{advice.status.replace('_', ' ')}</Tag>
                {advice.headline}
              </p>
              <ul className="mt-3 space-y-2 text-sm text-ink-100">
                {advice.suggestions.map((s, i) => (
                  <li key={i}>
                    <strong>{ACTION_LABEL[s.action]}</strong>
                    {s.symbol ? ` (${s.symbol})` : ''}: {s.detail}
                  </li>
                ))}
              </ul>
              {advice.risks.length > 0 && (
                <p className="mt-3 text-xs text-ink-400">Risks: {advice.risks.join(' · ')}</p>
              )}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function TradeHistory({ id }) {
  const history = useInfiniteQuery({
    queryKey: ['admin', 'user', id, 'trades'],
    initialPageParam: null,
    queryFn: ({ pageParam }) => {
      const cursor = pageParam
        ? `&before=${encodeURIComponent(pageParam.openTime)}&beforeId=${pageParam.id}`
        : '';
      return get(`/admin/users/${id}/trades?limit=30${cursor}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = history.data?.pages.flatMap((page) => page.trades) ?? [];
  return (
    <Panel title="Trade history">
      {history.error && (
        <p role="alert" className="mb-3 text-sm text-loss">
          {history.error.message}
        </p>
      )}
      {history.isLoading && <p className="mb-3 text-sm text-ink-400">Loading trade history…</p>}
      {history.data && (
        <DataTable
          rows={rows}
          empty="No closed copied trades yet."
          columns={[
            { key: 'closeTime', label: 'Closed', render: (t) => when(t.closeTime) },
            { key: 'strategy', label: 'Strategy' },
            { key: 'account', label: 'Account' },
            {
              key: 'symbol',
              label: 'Trade',
              render: (t) => `${t.side.toUpperCase()} ${t.symbol} · ${t.volume} lots`,
            },
            {
              key: 'prices',
              label: 'Open / close',
              render: (t) => `${t.openPrice ?? '—'} / ${t.closePrice ?? '—'}`,
            },
            {
              key: 'net',
              label: 'Net',
              align: 'right',
              render: (t) => formatMoney(t.net, t.currency, { signed: true }),
            },
          ]}
        />
      )}
      {history.hasNextPage && (
        <Button
          className="mt-4"
          size="sm"
          variant="secondary"
          loading={history.isFetchingNextPage}
          onClick={() => history.fetchNextPage()}
        >
          Show older trades
        </Button>
      )}
    </Panel>
  );
}

export function UserDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(null);
  const { data, error } = useQuery({
    queryKey: ['admin', 'user', id],
    queryFn: () => get(`/admin/users/${id}`),
  });
  const view = useMutation({
    mutationFn: () => post(`/admin/users/${id}/impersonate`),
    onSuccess: (d) => {
      // Held in memory only: closing the tab or pressing "Exit" ends it.
      setImpersonation(d.accessToken);
      navigate('/app');
    },
  });
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!data) return <p className="text-ink-400">Loading…</p>;
  const { user: u } = data;
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'user', id] });
  const suspend = (suspend) => async (reason) => {
    await post(`/admin/users/${id}/suspend`, { suspend, reason });
  };

  return (
    <div className="space-y-6">
      <Link to="/admin/users" className="text-sm text-ink-400 hover:text-ink-100">
        ← Users
      </Link>
      <PageHeader
        title={u.isSample ? `${u.name} (sample account)` : u.name}
        hint={`${u.email} · ${u.country} · joined ${when(u.createdAt)}`}
      >
        {u.role === 'user' && u.status === 'active' && (
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={view.isPending}
              onClick={() => view.mutate()}
            >
              View as this user (read-only)
            </Button>
            <Button size="sm" variant="danger" onClick={() => setAsking('suspend')}>
              Suspend
            </Button>
          </>
        )}
        {u.status === 'suspended' && (
          <Button size="sm" onClick={() => setAsking('restore')}>
            Restore
          </Button>
        )}
      </PageHeader>
      {view.error && (
        <p role="alert" className="text-loss">
          {view.error.message}
        </p>
      )}
      {asking && (
        <ReasonConfirm
          prompt={
            asking === 'suspend'
              ? 'Suspend this user? They are signed out everywhere immediately.'
              : 'Restore this user?'
          }
          action={suspend(asking === 'suspend')}
          onDone={() => {
            setAsking(null);
            refresh();
          }}
          onCancel={() => setAsking(null)}
        />
      )}
      <Panel title="Profile">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {[
            ['Signed up as', u.userType],
            ['Mode', u.experienceMode],
            ['Status', u.status],
            ['Identity', u.kycStatus],
            ['Email verified', u.emailVerified ? 'yes' : 'no'],
            ['Two-step sign-in', u.twoFactorEnabled ? 'on' : 'off'],
            ['Last sign-in', when(u.lastLoginAt) || 'never'],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-ink-400">{k}</dt>
              <dd className="mt-1 capitalize text-ink-100">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <Panel title="Broker accounts">
        <DataTable
          rows={data.accounts}
          empty="None."
          columns={[
            {
              key: 'login',
              label: 'Login',
              render: (a) => `${a.platform.toUpperCase()} #${a.login}`,
            },
            { key: 'server', label: 'Server' },
            {
              key: 'state',
              label: 'State',
              render: (a) => (a.removed ? <Tag>removed</Tag> : a.state),
            },
            {
              key: 'equity',
              label: 'Equity',
              align: 'right',
              render: (a) => (a.currency ? formatMoney(a.equity, a.currency) : ''),
            },
          ]}
        />
      </Panel>
      {u.role === 'user' && <Positions id={id} />}
      {u.role === 'user' && <TradeHistory id={id} />}
      <Panel title="Subscriptions">
        <DataTable
          rows={data.subscriptions}
          empty="None."
          columns={[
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
      </Panel>
      <Panel title="Recent payments">
        <DataTable
          rows={data.payments}
          empty="None."
          columns={[
            { key: 'createdAt', label: 'Date', render: (p) => when(p.createdAt) },
            { key: 'purpose', label: 'For' },
            { key: 'provider', label: 'Provider' },
            {
              key: 'amount',
              label: 'Amount',
              align: 'right',
              render: (p) => formatMoney(p.amount, p.currency),
            },
            { key: 'status', label: 'Status' },
          ]}
        />
      </Panel>
      <Panel title="Performance fee statements">
        <DataTable
          rows={data.fees}
          empty="None."
          columns={[
            { key: 'period', label: 'Period' },
            {
              key: 'fee',
              label: 'Fee',
              align: 'right',
              render: (f) => formatMoney(f.fee, f.currency),
            },
            { key: 'status', label: 'Status' },
            { key: 'dueAt', label: 'Due', render: (f) => when(f.dueAt) },
          ]}
        />
      </Panel>
    </div>
  );
}

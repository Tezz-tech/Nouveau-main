import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, del } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import PnlBadge from '../../components/ui/PnlBadge.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import { LinkProgress } from '../../components/app/LinkAccount.jsx';
import { formatMoney } from '../../lib/format.js';

const STATUS_TONE = {
  active: 'live',
  pending_payment: 'pending',
  past_due: 'error',
  paused: 'paused',
  cancelled: 'paused',
  expired: 'paused',
};
const PAUSE_TEXT = {
  user: 'Paused by you',
  risk_limit: 'Paused: your loss limit was reached',
  account_disconnected: 'Paused: broker account disconnected',
  unpaid_fee: 'Paused: a fee is unpaid',
  admin: 'Paused by Nouveau',
  kill_switch: 'Paused by Nouveau for safety',
};

/** One closed or open trade, in plain words. */
function TradeLine({ t, currency }) {
  const when = new Date(t.closeTime ?? t.openTime).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <li className="flex items-center justify-between gap-4 border-b border-navy-700 py-3 text-sm last:border-0">
      <div>
        <p className="text-ink-100">
          {t.status === 'open' ? 'Opened' : t.side === 'buy' ? 'Bought' : 'Sold'} {t.symbol}
          <span className="text-ink-400"> · {t.volume} lots</span>
        </p>
        <p className="text-xs text-ink-400">{when}</p>
        <p className="text-xs text-ink-400">
          Opened at {t.openPrice ?? '—'}
          {t.status === 'closed' && ` · closed at ${t.closePrice ?? '—'}`}
        </p>
      </div>
      {t.status === 'open' ? (
        <StatusPill tone="pending">Open</StatusPill>
      ) : (
        <PnlBadge value={t.net}>{formatMoney(t.net, currency, { signed: true })}</PnlBadge>
      )}
    </li>
  );
}

function Trades({ accountId, currency }) {
  const qc = useQueryClient();
  const key = ['trade-history', accountId];
  const history = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null,
    queryFn: ({ pageParam }) => {
      const cursor = pageParam
        ? `&before=${encodeURIComponent(pageParam.openTime)}&beforeId=${pageParam.id}`
        : '';
      return get(`/accounts/${accountId}/trades?limit=30${cursor}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const trades = history.data?.pages.flatMap((page) => page.trades) ?? [];
  // Live: merge each pushed trade into the list the moment it happens.
  const merge = useCallback(
    (t) =>
      qc.setQueryData(key, (old) => {
        if (!old?.pages.length) return old;
        const pages = old.pages.map((page) => ({
          ...page,
          trades: page.trades.filter((x) => x.id !== t.id),
        }));
        pages[0] = {
          ...pages[0],
          trades: [t, ...pages[0].trades].sort(
            (a, b) => new Date(b.openTime) - new Date(a.openTime),
          ),
        };
        return { ...old, pages };
      }),
    [qc, accountId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useSocketEvent('trade:opened', merge);
  useSocketEvent('trade:closed', merge);
  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Trade history</h2>
      {history.error && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {history.error.message}
        </p>
      )}
      {history.isPending && <p className="mt-3 text-sm text-ink-400">Loading trade history…</p>}
      {trades.length ? (
        <ul className="mt-3">
          {trades.map((t) => (
            <TradeLine key={t.id} t={t} currency={currency} />
          ))}
        </ul>
      ) : !history.isPending && !history.error ? (
        <p className="mt-3 text-sm text-ink-400">
          No trades yet. Trades will appear here as they are copied to your account.
        </p>
      ) : null}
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
    </section>
  );
}

function Subscriptions({ account }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['subs'] });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  const { data: subs = [] } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  useSocketEvent('subscription:updated', refresh);
  const mine = subs.filter((s) => s.tradingAccount === account.id && s.status !== 'cancelled');
  const act = useMutation({
    mutationFn: ({ id, action }) => post(`/subscriptions/${id}/${action}`),
    onSuccess: refresh,
  });
  const nameOf = (id) => strategies.find((s) => s.id === id)?.name ?? 'Strategy';

  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Strategies on this account</h2>
      <ul className="mt-3 space-y-3">
        {mine.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-navy-700 p-4 text-sm"
          >
            <div>
              <p className="text-ink-100">
                {nameOf(s.strategy)} <span className="text-ink-400">· {s.plan}</span>
              </p>
              {s.status === 'paused' && (
                <p className="text-xs text-ink-400">{PAUSE_TEXT[s.pauseReason]}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <StatusPill tone={STATUS_TONE[s.status]}>{s.status.replace('_', ' ')}</StatusPill>
              {(s.status === 'pending_payment' ||
                s.status === 'past_due' ||
                (s.status === 'paused' && s.pauseReason === 'unpaid_fee')) && (
                <Link to={`/app/billing/checkout/${s.id}`}>
                  <Button size="sm">Pay</Button>
                </Link>
              )}
              {['active', 'past_due'].includes(s.status) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => act.mutate({ id: s.id, action: 'pause' })}
                >
                  Pause
                </Button>
              )}
              {s.status === 'paused' && ['user', 'risk_limit'].includes(s.pauseReason) && (
                <Button size="sm" onClick={() => act.mutate({ id: s.id, action: 'resume' })}>
                  Resume
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                onClick={() => act.mutate({ id: s.id, action: 'cancel' })}
              >
                Stop
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {act.error && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {act.error.message}
        </p>
      )}

      <Link
        to="/app/strategies"
        className="mt-5 inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
      >
        Add a strategy
      </Link>
    </section>
  );
}

export default function AccountDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { data: account, error } = useQuery({
    queryKey: ['account', id],
    queryFn: () => get(`/accounts/${id}`).then((d) => d.account),
  });
  useSocketEvent('account:updated', (a) => a.id === id && qc.setQueryData(['account', id], a));
  useSocketEvent(
    'equity:update',
    (e) =>
      e.accountId === id &&
      qc.setQueryData(
        ['account', id],
        (old) => old && { ...old, balance: e.balance, equity: e.equity },
      ),
  );
  const disconnect = useMutation({
    mutationFn: () => del(`/accounts/${id}`),
    onSuccess: () => navigate('/app/accounts'),
  });

  if (error) return <p className="text-loss">{error.message}</p>;
  if (!account) return <p className="text-ink-400">Loading…</p>;
  if (account.connectionState !== 'connected')
    return (
      <div>
        <Link to="/app/accounts" className="text-sm text-ink-400 hover:text-ink-100">
          ← All accounts
        </Link>
        <h1 className="mt-3 text-3xl text-ink-100">#{account.login}</h1>
        <LinkProgress accountId={id} />
      </div>
    );

  return (
    <div className="space-y-6">
      <Link to="/app/accounts" className="text-sm text-ink-400 hover:text-ink-100">
        ← All accounts
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl text-ink-100">{account.brokerName ?? account.server}</h1>
          <p className="text-sm text-ink-400">
            {account.platform.toUpperCase()} · #{account.login} · 1:{account.leverage}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase tracking-wider text-ink-400">Balance</p>
          <p className="font-display text-4xl tabular-nums text-ink-100">
            {formatMoney(account.balance, account.currency)}
          </p>
          <p className="text-xs text-ink-400">
            Equity {formatMoney(account.equity, account.currency)}
          </p>
        </div>
      </header>
      <Subscriptions account={account} />
      <Trades accountId={id} currency={account.currency} />
      <section className="rounded-xl border border-navy-700 p-6">
        <h2 className="font-display text-xl text-ink-100">Disconnect</h2>
        <p className="mt-2 max-w-xl text-sm text-ink-400">
          Stops copying and removes the connection. Your money stays in your broker account. Trades
          that are already open are handled as each strategy&apos;s page explains.
        </p>
        {!confirm ? (
          <Button className="mt-4" variant="danger" onClick={() => setConfirm(true)}>
            Disconnect this account
          </Button>
        ) : (
          <div className="mt-4 flex gap-3">
            <Button
              variant="danger"
              loading={disconnect.isPending}
              onClick={() => disconnect.mutate()}
            >
              Yes, disconnect
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

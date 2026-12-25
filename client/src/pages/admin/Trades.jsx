import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import PnlSummary from '../../components/PnlSummary.jsx';
import Button from '../../components/ui/Button.jsx';
import { DataTable, PageHeader, when } from '../../components/admin/ui.jsx';

/** The agent's results are in dollars; customers' trades are stored in cents. */
const result = (t, agent) => {
  if (t.net == null) return '—';
  return formatMoney(agent ? Math.round(t.net * 100) : t.net, t.currency, { signed: true });
};

export default function Trades() {
  const [source, setSource] = useState('customers');
  const agent = source === 'agent';
  const history = useInfiniteQuery({
    queryKey: ['admin', 'trades', source],
    initialPageParam: null,
    queryFn: ({ pageParam }) => {
      const cursor = pageParam
        ? `&before=${encodeURIComponent(pageParam.closeTime)}&beforeId=${pageParam.id}`
        : '';
      return get(`/admin/trades?source=${source}${cursor}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = history.data?.pages.flatMap((p) => p.trades) ?? [];
  const who = agent
    ? [{ key: 'tier', label: 'Agent', render: (t) => <span className="capitalize">{t.tier}</span> }]
    : [
        {
          key: 'customer',
          label: 'Customer',
          render: (t) =>
            t.userId ? (
              <Link to={`/admin/users/${t.userId}`} className="text-gold-400 underline">
                {t.customer}
              </Link>
            ) : (
              t.customer
            ),
        },
        { key: 'strategy', label: 'Strategy' },
        { key: 'account', label: 'Account' },
      ];
  return (
    <div className="space-y-4">
      <PageHeader title="Trading history" hint="Closed trades, newest first." />
      <PnlSummary summary={history.data?.pages[0].summary} />
      <div role="group" aria-label="Show" className="flex gap-2">
        {[
          ['customers', 'Customer trades'],
          ['agent', 'AI agent trades'],
        ].map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={source === v}
            onClick={() => setSource(v)}
            className={`min-h-9 rounded-full border px-4 text-sm ${source === v ? 'border-gold-500 text-gold-400' : 'border-navy-700 text-ink-400 hover:text-ink-100'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {history.error && (
        <p role="alert" className="text-sm text-loss">
          {history.error.message}
        </p>
      )}
      {history.isLoading && <p className="text-sm text-ink-400">Loading trades…</p>}
      {history.data && (
        <DataTable
          rows={rows}
          empty={
            agent ? 'The AI agent has no closed trades yet.' : 'No closed customer trades yet.'
          }
          columns={[
            { key: 'closeTime', label: 'Closed', render: (t) => when(t.closeTime) },
            ...who,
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
            { key: 'net', label: 'Result', align: 'right', render: (t) => result(t, agent) },
          ]}
        />
      )}
      {history.hasNextPage && (
        <Button
          size="sm"
          variant="secondary"
          loading={history.isFetchingNextPage}
          onClick={() => history.fetchNextPage()}
        >
          Show older trades
        </Button>
      )}
    </div>
  );
}

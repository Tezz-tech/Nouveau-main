import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { get } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import { useSocketEvent } from '../../lib/socket.js';
import { symbolName } from '../../lib/me.js';
import PnlSummary from '../../components/PnlSummary.jsx';
import Button from '../../components/ui/Button.jsx';

const when = (d) =>
  d
    ? new Date(d).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

/** Every closed trade copied to the customer's accounts, newest first. */
export default function History() {
  const qc = useQueryClient();
  useSocketEvent('trade:closed', () => qc.invalidateQueries({ queryKey: ['trade-history'] }));
  const q = useInfiniteQuery({
    queryKey: ['trade-history'],
    initialPageParam: null,
    queryFn: ({ pageParam }) => {
      const cursor = pageParam
        ? `?before=${encodeURIComponent(pageParam.openTime)}&beforeId=${pageParam.id}`
        : '';
      return get(`/me/trades${cursor}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.trades) ?? [];

  if (q.isLoading) return <p className="text-ink-400">Loading…</p>;
  return (
    <div className="space-y-6">
      <h1 className="text-3xl text-ink-100">Trading history</h1>
      <PnlSummary summary={q.data?.pages[0].summary} />
      {q.error && (
        <p role="alert" className="text-sm text-loss">
          {q.error.message}
        </p>
      )}
      {!q.error && !rows.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          No closed trades yet. A trade appears here once it has closed on your account.
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-navy-700 bg-navy-900 p-4">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Your closed trades, newest first</caption>
            <thead className="text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className="py-2 pr-4">Closed</th>
                <th className="pr-4">Trade</th>
                <th className="pr-4 text-right">Result</th>
                <th className="pr-4">Strategy</th>
                <th className="pr-4">Account</th>
                <th className="text-right">Open / close</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-t border-navy-700">
                  <td className="py-2 pr-4 text-ink-100">{when(t.closeTime)}</td>
                  <td className="pr-4 text-ink-100">
                    {t.side.toUpperCase()} {symbolName(t.symbol)}{' '}
                    <span className="text-ink-400">{t.volume}</span>
                  </td>
                  <td
                    className={`pr-4 text-right tabular-nums ${t.net < 0 ? 'text-loss' : 'text-profit'}`}
                  >
                    {formatMoney(t.net, t.currency, { signed: true })}
                  </td>
                  <td className="pr-4 text-ink-400">{t.strategy}</td>
                  <td className="pr-4 text-ink-400">{t.account}</td>
                  <td className="text-right tabular-nums text-ink-400">
                    {t.openPrice ?? '—'} / {t.closePrice ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <Button
          variant="secondary"
          loading={q.isFetchingNextPage}
          onClick={() => q.fetchNextPage()}
        >
          Show older trades
        </Button>
      )}
    </div>
  );
}

import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import { timeAgo } from '../../lib/me.js';

/** Where a notification should take you, from what it carries. */
function target(n) {
  const d = n.data ?? {};
  if (d.statementId) return `/app/billing/fees/${d.statementId}`;
  if (n.type.startsWith('payment') || n.type.startsWith('fee') || n.type.includes('renewal'))
    return '/app/billing';
  if (n.type.startsWith('account')) return '/app/accounts';
  if (n.type.startsWith('subscription')) return '/app/subscriptions';
  return null;
}

export default function Notifications() {
  const qc = useQueryClient();
  const key = ['notifications'];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => get('/notifications') });
  useSocketEvent('notification:new', () => qc.invalidateQueries({ queryKey: key }));
  const readAll = useMutation({
    mutationFn: () => post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const read = useMutation({
    mutationFn: (id) => post(`/notifications/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  if (isLoading) return <p className="text-ink-400">Loading…</p>;
  const list = data?.notifications ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl text-ink-100">Notifications</h1>
        {data?.unread > 0 && (
          <Button
            size="sm"
            variant="secondary"
            loading={readAll.isPending}
            onClick={() => readAll.mutate()}
          >
            Mark all as read
          </Button>
        )}
      </div>
      {!list.length && (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-sm text-ink-400">
          Nothing yet. Updates about your accounts, payments and strategies appear here.
        </p>
      )}
      <ul className="divide-y divide-navy-700 rounded-xl border border-navy-700 bg-navy-900">
        {list.map((n) => {
          const to = target(n);
          return (
            <li key={n.id} className="flex items-start justify-between gap-4 p-4 text-sm">
              <div className="min-w-0">
                <p className={n.read ? 'text-ink-400' : 'text-ink-100'}>
                  {!n.read && (
                    <>
                      <span
                        aria-hidden="true"
                        className="mr-2 inline-block h-2 w-2 rounded-full bg-gold-500"
                      />
                      <span className="sr-only">Unread: </span>
                    </>
                  )}
                  {n.title}
                </p>
                {n.body && (
                  <p className="mt-1 whitespace-pre-line break-words text-ink-400">
                    {n.body.split('\n')[0]}
                  </p>
                )}
                <p className="mt-1 text-xs text-ink-400">{timeAgo(n.createdAt)}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                {to && (
                  <Link
                    to={to}
                    onClick={() => !n.read && read.mutate(n.id)}
                    className="text-gold-400 underline underline-offset-2"
                  >
                    Open
                  </Link>
                )}
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => read.mutate(n.id)}
                    className="text-xs text-ink-400 hover:text-ink-100"
                  >
                    Mark read
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

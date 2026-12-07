import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';
import { DataTable, PageHeader, Tag, field, when } from '../../components/admin/ui.jsx';

const TONE = { high: 'bad', medium: 'warn', low: 'plain' };

export default function Calendar() {
  const qc = useQueryClient();
  const [impact, setImpact] = useState('important');
  const [day, setDay] = useState('upcoming');
  const { data, error } = useQuery({
    queryKey: ['admin', 'calendar'],
    queryFn: () => get('/admin/calendar'),
  });
  const refresh = useMutation({
    mutationFn: () => post('/admin/calendar/refresh'),
    onSuccess: (d) => qc.setQueryData(['admin', 'calendar'], d),
  });
  const today = new Date().toDateString();
  const rows = data?.events.filter(
    (e) =>
      (impact === 'all' || (impact === 'high' ? e.impact === 'high' : e.impact !== 'low')) &&
      (day === 'today'
        ? new Date(e.at).toDateString() === today
        : new Date(e.at).getTime() > Date.now() - 3_600_000),
  );
  return (
    <div>
      <PageHeader
        title="Economic calendar"
        hint={`Pulled automatically through the day. Bots and the AI agent pause around high-impact news.${data?.syncedAt ? ` Last updated ${when(data.syncedAt)}.` : ''}`}
      >
        <Button size="sm" loading={refresh.isPending} onClick={() => refresh.mutate()}>
          Refresh now
        </Button>
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="text-sm text-ink-400">
          Show
          <select value={day} onChange={(e) => setDay(e.target.value)} className={field}>
            <option value="upcoming">Upcoming this week</option>
            <option value="today">Today only</option>
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Impact
          <select value={impact} onChange={(e) => setImpact(e.target.value)} className={field}>
            <option value="important">High and medium</option>
            <option value="high">High only</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>
      {error && <p className="text-loss">{error.message}</p>}
      {data?.error && <p className="mb-3 text-sm text-gold-400">{data.error}</p>}
      {!data && !error && <p className="text-ink-400">Loading…</p>}
      {data && (
        <DataTable
          rows={rows}
          empty="No events match."
          columns={[
            { key: 'at', label: 'When (your time)', render: (e) => when(e.at) },
            { key: 'currency', label: 'Currency' },
            {
              key: 'impact',
              label: 'Impact',
              render: (e) => <Tag tone={TONE[e.impact]}>{e.impact}</Tag>,
            },
            { key: 'title', label: 'Event' },
            { key: 'forecast', label: 'Forecast', align: 'right' },
            { key: 'previous', label: 'Previous', align: 'right' },
          ]}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import { Link } from 'react-router-dom';
import { PageHeader, Panel, Tag, TypedConfirm, field, when } from '../../components/admin/ui.jsx';

const TONE = { online: 'live', degraded: 'pending', offline: 'error' };
const MODE = {
  normal: ['Normal', 'good'],
  close_only: ['Close only', 'warn'],
  halt: ['Halted', 'bad'],
};

function Secrets({ made, onClose }) {
  return (
    <Panel title="Copy these now">
      <p className="mb-3 text-sm text-gold-400">
        They are shown once. If you lose them, rotate the credentials.
      </p>
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="text-ink-400">Bot id</dt>
          <dd className="break-all font-mono text-ink-100">{made.bot.id}</dd>
        </div>
        <div>
          <dt className="text-ink-400">API key</dt>
          <dd className="break-all font-mono text-ink-100">{made.apiKey}</dd>
        </div>
        <div>
          <dt className="text-ink-400">Signing secret</dt>
          <dd className="break-all font-mono text-ink-100">{made.signingSecret}</dd>
        </div>
      </dl>
      <Button className="mt-4" size="sm" variant="secondary" onClick={onClose}>
        I have saved them
      </Button>
    </Panel>
  );
}

function Events({ id }) {
  const { data } = useQuery({
    queryKey: ['admin', 'bot-events', id],
    queryFn: () => get(`/admin/bots/${id}/events`),
    refetchInterval: 15_000,
  });
  if (!data?.events?.length) return <p className="text-sm text-ink-400">No events yet.</p>;
  return (
    <ul className="max-h-56 divide-y divide-navy-700 overflow-y-auto text-xs">
      {data.events.map((e) => (
        <li key={e._id} className="flex gap-3 py-2">
          <span className="w-28 shrink-0 text-ink-400">{when(e.at)}</span>
          <Tag tone={e.type === 'error' ? 'bad' : 'plain'}>{e.type}</Tag>
          <span className="min-w-0 break-words text-ink-100">
            {e.payload?.message ?? JSON.stringify(e.payload)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function BotCard({ b, onChange }) {
  const [asking, setAsking] = useState(null);
  const qc = useQueryClient();
  const [made, setMade] = useState(null);
  const rotate = useMutation({
    mutationFn: () => post(`/admin/bots/${b.id}/rotate`),
    onSuccess: (d) => setMade(d),
  });
  const enabled = useMutation({
    mutationFn: (v) => post(`/admin/bots/${b.id}/enabled`, { enabled: v }),
    onSuccess: onChange,
  });
  const [label, tone] = MODE[b.control?.mode ?? 'normal'];
  const modes = ['normal', 'close_only', 'halt'].filter((m) => m !== (b.control?.mode ?? 'normal'));
  return (
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl text-ink-100">{b.name}</h2>
          <p className="text-xs text-ink-400">
            {b.strategyName ?? 'No strategy'} · key {b.keyPrefix}… · v{b.version ?? '?'}
          </p>
          <p className="text-xs text-ink-400">
            Last heartbeat {b.lastHeartbeatAt ? when(b.lastHeartbeatAt) : 'never'}
            {b.heartbeat ? ` · ${b.heartbeat.openPositions ?? 0} open positions` : ''}
            {b.heartbeat?.equity != null ? ` · equity ${b.heartbeat.equity}` : ''}
          </p>
          {b.heartbeat?.message && <p className="text-xs text-gold-400">{b.heartbeat.message}</p>}
          {b.master && (
            <p className="text-xs text-ink-400">
              {b.master.unavailable
                ? `Master account ${b.master.label}: could not be read right now.`
                : `Master account ${b.master.label}: balance ${b.master.balance} ${b.master.currency}, equity ${b.master.equity}, floating ${b.master.floating > 0 ? '+' : ''}${b.master.floating}`}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <StatusPill tone={TONE[b.status]}>{b.status}</StatusPill>
          <Tag tone={tone}>{label}</Tag>
          {!b.enabled && <Tag tone="bad">disabled</Tag>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {b.strategy &&
          modes.map((m) => (
            <Button
              key={m}
              size="sm"
              variant={m === 'halt' ? 'danger' : 'secondary'}
              onClick={() => setAsking(m)}
            >
              {m === 'normal'
                ? 'Back to normal'
                : m === 'close_only'
                  ? 'Close only'
                  : 'Halt (pauses subscribers)'}
            </Button>
          ))}
        <Button size="sm" variant="ghost" onClick={() => enabled.mutate(!b.enabled)}>
          {b.enabled ? 'Disable' : 'Enable'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={rotate.isPending}
          onClick={() => rotate.mutate()}
        >
          Rotate credentials
        </Button>
      </div>
      {asking && (
        <div className="mt-4">
          <TypedConfirm
            prompt={
              asking === 'halt'
                ? `Halt ${b.strategyName}. The bot is told to stop trading and every subscriber is paused and notified.`
                : asking === 'close_only'
                  ? `Tell the bot to close positions only. Subscribers keep copying.`
                  : `Return ${b.strategyName} to normal. Subscribers paused by a kill switch restart.`
            }
            expected={b.strategyName}
            action={({ confirm, reason }) =>
              post(`/admin/strategies/${b.strategy}/kill-switch`, { mode: asking, confirm, reason })
            }
            onDone={() => {
              setAsking(null);
              qc.invalidateQueries({ queryKey: ['admin'] });
            }}
            onCancel={() => setAsking(null)}
            danger={asking !== 'normal'}
          />
        </div>
      )}
      {made && (
        <div className="mt-4">
          <Secrets made={made} onClose={() => setMade(null)} />
        </div>
      )}
      {(rotate.error || enabled.error) && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {(rotate.error ?? enabled.error).message}
        </p>
      )}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-ink-400">Recent events</summary>
        <div className="mt-2">
          <Events id={b.id} />
        </div>
      </details>
    </Panel>
  );
}

export default function Bots() {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(null);
  const [made, setMade] = useState(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'bots'] });
  useSocketEvent('bot:heartbeat', refresh);
  useSocketEvent('bot:mode', refresh);
  const { data } = useQuery({
    queryKey: ['admin', 'bots'],
    queryFn: () => get('/admin/bots'),
    refetchInterval: 30_000,
  });
  const { data: strategies } = useQuery({
    queryKey: ['admin', 'strategies'],
    queryFn: () => get('/admin/strategies'),
  });
  const create = useMutation({
    mutationFn: (b) => post('/admin/bots', b),
    onSuccess: (d) => {
      setMade(d);
      refresh();
    },
  });
  const global = data?.global ?? { mode: 'normal' };
  const free = (strategies?.strategies ?? []).filter(
    (s) => !data?.bots.some((b) => b.strategy === s._id),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bots and kill switches"
        hint="Bots must read their control settings before opening any trade. A halt also pauses every subscriber on that strategy."
      >
        <Link to="/admin/studio" className="text-sm text-gold-400 underline">
          Write and assign rules in the Strategy Studio
        </Link>
      </PageHeader>
      <Panel title="Global kill switch">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-400">
            Overrides every bot and strategy. Now:{' '}
            <Tag tone={MODE[global.mode][1]}>{MODE[global.mode][0]}</Tag>
            {global.reason ? ` (${global.reason})` : ''}
          </p>
          <div className="flex gap-2">
            {['normal', 'close_only', 'halt']
              .filter((m) => m !== global.mode)
              .map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={m === 'halt' ? 'danger' : 'secondary'}
                  onClick={() => setAsking(m)}
                >
                  {m === 'normal' ? 'Lift' : m === 'close_only' ? 'Close only' : 'Halt everything'}
                </Button>
              ))}
          </div>
        </div>
        {asking && (
          <div className="mt-4">
            <TypedConfirm
              prompt={
                asking === 'halt'
                  ? 'Halt EVERY strategy. All bots are told to stop and all subscribers are paused.'
                  : asking === 'normal'
                    ? 'Lift the global switch. Subscribers it paused restart.'
                    : 'Tell every bot to close positions only.'
              }
              expected="ALL STRATEGIES"
              action={({ confirm, reason }) =>
                post('/admin/kill-switch', { mode: asking, confirm, reason })
              }
              onDone={() => {
                setAsking(null);
                qc.invalidateQueries({ queryKey: ['admin'] });
              }}
              onCancel={() => setAsking(null)}
              danger={asking !== 'normal'}
            />
          </div>
        )}
      </Panel>

      {made && <Secrets made={made} onClose={() => setMade(null)} />}
      {data?.bots.map((b) => (
        <BotCard key={b.id} b={b} onChange={refresh} />
      ))}
      {data && !data.bots.length && <p className="text-sm text-ink-400">No bots yet.</p>}

      <Panel title="New bot">
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({
              name: f.get('name'),
              ...(f.get('strategy') ? { strategyId: f.get('strategy') } : {}),
              symbols: String(f.get('symbols'))
                .split(',')
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean),
            });
            e.currentTarget.reset();
          }}
        >
          <label className="text-sm text-ink-400">
            Name
            <input name="name" required minLength={2} className={field} />
          </label>
          <label className="text-sm text-ink-400">
            Strategy it trades
            <select name="strategy" className={field}>
              <option value="">None yet</option>
              {free.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-ink-400">
            Prediction symbols (blank = all offered)
            <input name="symbols" placeholder="XAUUSD, EURUSD" className={field} />
          </label>
          <div className="sm:col-span-3">
            <Button type="submit" size="sm" loading={create.isPending}>
              Create bot
            </Button>
          </div>
          {create.error && (
            <p role="alert" className="text-sm text-loss sm:col-span-3">
              {create.error.details?.[0]?.message ?? create.error.message}
            </p>
          )}
        </form>
      </Panel>
    </div>
  );
}

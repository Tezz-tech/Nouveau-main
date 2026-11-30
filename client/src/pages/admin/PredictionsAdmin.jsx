import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, patch } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import { useAuth } from '../../store/auth.js';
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

const STATUS_TONE = {
  tp1_hit: 'good',
  tp2_hit: 'good',
  tp3_hit: 'good',
  sl_hit: 'bad',
  expired: 'plain',
  invalidated: 'warn',
  pending: 'plain',
  triggered: 'warn',
};

function Override({ p, onDone, onCancel }) {
  const [status, setStatus] = useState('sl_hit');
  return (
    <Panel title={`Override ${p.symbol} ${p.direction}`}>
      <p className="mb-3 text-sm text-ink-400">
        Only for a clear data fault. The platform&apos;s own grade (<strong>{p.status}</strong>) is
        kept on the record, the prediction is marked as overridden to everyone who sees it, and this
        is audited.
      </p>
      <label className="mb-3 block text-sm text-ink-400">
        Correct result
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className={`${field} w-56`}
        >
          {['sl_hit', 'tp1_hit', 'tp2_hit', 'tp3_hit', 'expired', 'invalidated'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <ReasonConfirm
        prompt="Explain why this grade is wrong (at least 10 characters)."
        label="Override"
        action={(reason) => post(`/admin/predictions/${p.id}/override`, { status, reason })}
        onDone={onDone}
        onCancel={onCancel}
      />
    </Panel>
  );
}

function Plans() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => get('/admin/settings'),
  });
  const role = useAuth((s) => s.user?.role);
  const save = useMutation({
    mutationFn: (b) => patch('/admin/settings', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'settings'] }),
  });
  const s = data?.settings;
  if (!s) return null;
  const list = (v) => v.join(', ');
  return (
    <Panel title="Access, plan and preview">
      {role !== 'super_admin' && (
        <p className="mb-3 text-sm text-ink-400">Only a super admin can change these.</p>
      )}
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const codes = (k) =>
            String(f.get(k))
              .split(',')
              .map((x) => x.trim().toUpperCase())
              .filter(Boolean);
          save.mutate({
            predictionsEnabled: f.get('enabled') === 'on',
            predictionsIncludedWithSubscription: f.get('included') === 'on',
            predictionsMonthlyUsdCents: Math.round(Number(f.get('price')) * 100),
            predictionsPreviewDelayMinutes: Number(f.get('delay')),
            predictionsSymbols: codes('symbols'),
            predictionsTimeframes: codes('timeframes'),
            predictionsBlockedCountries: codes('blocked'),
          });
        }}
      >
        <fieldset disabled={role !== 'super_admin'} className="contents">
          <label className="flex items-center gap-2 text-sm text-ink-100">
            <input type="checkbox" name="enabled" defaultChecked={s.predictionsEnabled} />{' '}
            Predictions are on
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-100">
            <input
              type="checkbox"
              name="included"
              defaultChecked={s.predictionsIncludedWithSubscription}
            />{' '}
            Included with any active subscription
          </label>
          <span />
          <label className="text-sm text-ink-400">
            Monthly plan ($, 0 = off)
            <input
              name="price"
              type="number"
              step="0.01"
              min="0"
              defaultValue={(s.predictionsMonthlyUsdCents / 100).toFixed(2)}
              className={field}
            />
          </label>
          <label className="text-sm text-ink-400">
            Preview delay (minutes)
            <input
              name="delay"
              type="number"
              min="0"
              defaultValue={s.predictionsPreviewDelayMinutes}
              className={field}
            />
          </label>
          <span />
          <label className="text-sm text-ink-400">
            Symbols
            <input name="symbols" defaultValue={list(s.predictionsSymbols)} className={field} />
          </label>
          <label className="text-sm text-ink-400">
            Timeframes
            <input
              name="timeframes"
              defaultValue={list(s.predictionsTimeframes)}
              className={field}
            />
          </label>
          <label className="text-sm text-ink-400">
            Off in countries (codes)
            <input
              name="blocked"
              defaultValue={list(s.predictionsBlockedCountries)}
              className={field}
            />
          </label>
          <div className="sm:col-span-3">
            <Button type="submit" size="sm" loading={save.isPending}>
              Save
            </Button>{' '}
            {save.isSuccess && <span className="ml-2 text-sm text-profit">Saved</span>}{' '}
            {save.error && (
              <span role="alert" className="ml-2 text-sm text-loss">
                {save.error.details?.[0]?.message ?? save.error.message}
              </span>
            )}
          </div>
        </fieldset>
      </form>
    </Panel>
  );
}

export default function PredictionsAdmin() {
  const qc = useQueryClient();
  const role = useAuth((s) => s.user?.role);
  const [overriding, setOverriding] = useState(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'predictions'] });
  useSocketEvent('prediction:new', refresh);
  useSocketEvent('prediction:updated', refresh);
  const { data } = useQuery({
    queryKey: ['admin', 'predictions', 'list'],
    queryFn: () => get('/admin/predictions?limit=100'),
  });
  const { data: acc } = useQuery({
    queryKey: ['admin', 'predictions', 'accuracy'],
    queryFn: () => get('/admin/predictions/accuracy'),
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title="Predictions"
        hint="Every prediction is graded by the platform from the broker price feed, never by the bot."
      />
      {acc && (
        <Panel title="Accuracy by bot">
          <DataTable
            rowKey="bot"
            rows={acc.bots}
            empty="No bots yet."
            columns={[
              { key: 'name', label: 'Bot' },
              { key: 'published', label: 'Published', align: 'right' },
              { key: 'graded', label: 'Graded', align: 'right' },
              {
                key: 'winRatePct',
                label: 'Win rate',
                align: 'right',
                render: (b) => (b.winRatePct == null ? 'n/a' : `${b.winRatePct}%`),
              },
              { key: 'avgR', label: 'Average R', align: 'right', render: (b) => b.avgR ?? 'n/a' },
              { key: 'losses', label: 'Stops', align: 'right' },
              { key: 'expired', label: 'Expired', align: 'right' },
              { key: 'invalidated', label: 'Withdrawn', align: 'right' },
            ]}
          />
        </Panel>
      )}
      {overriding && (
        <Override
          p={overriding}
          onDone={() => {
            setOverriding(null);
            refresh();
          }}
          onCancel={() => setOverriding(null)}
        />
      )}
      <DataTable
        rows={data?.predictions}
        empty="Nothing published yet."
        columns={[
          { key: 'publishedAt', label: 'Published', render: (p) => when(p.publishedAt) },
          { key: 'botName', label: 'Bot' },
          { key: 'symbol', label: 'Symbol', render: (p) => `${p.symbol} ${p.timeframe}` },
          { key: 'direction', label: 'Side' },
          {
            key: 'levels',
            label: 'Entry / SL / TP',
            render: (p) =>
              `${p.entryZone?.from}–${p.entryZone?.to} / ${p.stopLoss} / ${p.takeProfits?.join(', ')}`,
          },
          { key: 'confidence', label: 'Conf.', align: 'right' },
          {
            key: 'status',
            label: 'Status',
            render: (p) => (
              <span>
                <Tag tone={STATUS_TONE[p.status]}>{p.status}</Tag>
                {p.overridden && <Tag tone="warn">overridden</Tag>}
              </span>
            ),
          },
          { key: 'r', label: 'R', align: 'right', render: (p) => p.outcome?.resultR ?? '' },
          {
            key: 'act',
            label: '',
            render: (p) =>
              role === 'super_admin' && (
                <Button size="sm" variant="ghost" onClick={() => setOverriding(p)}>
                  Override
                </Button>
              ),
          },
        ]}
      />
      <Plans />
    </div>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, patch } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';
import {
  DataTable,
  PageHeader,
  Panel,
  Tag,
  TypedConfirm,
  field,
} from '../../components/admin/ui.jsx';

const usd = (c) => (c / 100).toFixed(2);

function EditStrategy({ s, onDone }) {
  const monthly = s.plans.find((p) => p.interval === 'monthly')?.priceUsdCents;
  const quarterly = s.plans.find((p) => p.interval === 'quarterly')?.priceUsdCents;
  const save = useMutation({
    mutationFn: (body) => patch(`/admin/strategies/${s._id}`, body),
    onSuccess: onDone,
  });
  return (
    <Panel title={`Edit ${s.name}`}>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const plans = [];
          if (f.get('monthly'))
            plans.push({
              interval: 'monthly',
              priceUsdCents: Math.round(Number(f.get('monthly')) * 100),
            });
          if (f.get('quarterly'))
            plans.push({
              interval: 'quarterly',
              priceUsdCents: Math.round(Number(f.get('quarterly')) * 100),
            });
          save.mutate({
            tagline: f.get('tagline'),
            riskLevel: Number(f.get('riskLevel')),
            performanceFeePct: Number(f.get('fee')),
            minAccountBalanceUsdCents: Math.round(Number(f.get('min')) * 100),
            onPause: f.get('onPause'),
            visibility: f.get('visibility'),
            plans,
          });
        }}
      >
        <label className="text-sm text-ink-400 sm:col-span-3">
          Tagline
          <input name="tagline" defaultValue={s.tagline} className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Monthly price ($)
          <input
            name="monthly"
            type="number"
            step="0.01"
            min="0"
            defaultValue={monthly != null ? usd(monthly) : ''}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Quarterly price ($)
          <input
            name="quarterly"
            type="number"
            step="0.01"
            min="0"
            defaultValue={quarterly != null ? usd(quarterly) : ''}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Performance fee (%)
          <input
            name="fee"
            type="number"
            step="0.5"
            min="0"
            max="100"
            defaultValue={s.performanceFeePct}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Minimum balance ($)
          <input
            name="min"
            type="number"
            step="1"
            min="0"
            defaultValue={usd(s.minAccountBalanceUsdCents ?? 0)}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Risk level (1 to 5)
          <input
            name="riskLevel"
            type="number"
            min="1"
            max="5"
            defaultValue={s.riskLevel}
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          When copying pauses
          <select name="onPause" defaultValue={s.onPause} className={field}>
            <option value="leave_open">Leave positions open</option>
            <option value="close_positions">Close positions</option>
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Visibility
          <select name="visibility" defaultValue={s.visibility} className={field}>
            <option value="public">Public</option>
            <option value="hidden">Hidden</option>
          </select>
        </label>
        <div className="flex items-end gap-2 sm:col-span-3">
          <Button type="submit" size="sm" loading={save.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {save.error && (
            <span role="alert" className="text-sm text-loss">
              {save.error.details?.[0]?.message ?? save.error.message}
            </span>
          )}
        </div>
      </form>
    </Panel>
  );
}

function CreateStrategy({ masters, onDone }) {
  const create = useMutation({
    mutationFn: (b) => post('/admin/strategies', b),
    onSuccess: onDone,
  });
  return (
    <Panel title="New strategy">
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          create.mutate({
            name: f.get('name'),
            slug: f.get('slug'),
            riskLevel: Number(f.get('riskLevel')),
            markets: String(f.get('markets'))
              .split(',')
              .map((m) => m.trim().toUpperCase())
              .filter(Boolean),
            masterAccountId: f.get('master'),
            plans: [
              { interval: 'monthly', priceUsdCents: Math.round(Number(f.get('monthly')) * 100) },
              {
                interval: 'quarterly',
                priceUsdCents: Math.round(Number(f.get('quarterly')) * 100),
              },
            ],
            performanceFeePct: Number(f.get('fee')),
          });
        }}
      >
        <label className="text-sm text-ink-400">
          Name
          <input name="name" required className={field} />
        </label>
        <label className="text-sm text-ink-400">
          URL name (lowercase, hyphens)
          <input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Master account
          <select name="master" required className={field}>
            {masters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Markets (comma separated)
          <input name="markets" required defaultValue="XAUUSD" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Risk level
          <input
            name="riskLevel"
            type="number"
            min="1"
            max="5"
            defaultValue="3"
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Performance fee (%)
          <input name="fee" type="number" step="0.5" defaultValue="25" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Monthly price ($)
          <input name="monthly" type="number" step="0.01" min="0" required className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Quarterly price ($)
          <input name="quarterly" type="number" step="0.01" min="0" required className={field} />
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit" size="sm" loading={create.isPending}>
            Create (as draft)
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        {create.error && (
          <p role="alert" className="text-sm text-loss sm:col-span-3">
            {create.error.details?.[0]?.message ?? create.error.message}
          </p>
        )}
      </form>
    </Panel>
  );
}

function Masters() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin', 'masters'],
    queryFn: () => get('/admin/master-accounts'),
  });
  const create = useMutation({
    mutationFn: (b) => post('/admin/master-accounts', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'masters'] }),
  });
  return (
    <Panel title="Master accounts">
      <p className="mb-3 text-sm text-ink-400">
        The trading accounts strategies run on. The password is sent to MetaApi once and is not
        stored.
      </p>
      <DataTable
        rows={data?.masters}
        empty="No master accounts yet."
        columns={[
          { key: 'label', label: 'Label' },
          {
            key: 'server',
            label: 'Server',
            render: (m) => `${m.platform.toUpperCase()} ${m.server}`,
          },
          { key: 'connectionState', label: 'State' },
        ]}
      />
      <form
        className="mt-4 grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          create.mutate({
            label: f.get('label'),
            platform: f.get('platform'),
            server: f.get('server'),
            login: f.get('login'),
            password: f.get('password'),
          });
          e.currentTarget.reset();
        }}
      >
        <label className="text-sm text-ink-400">
          Label
          <input name="label" required className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Platform
          <select name="platform" className={field}>
            <option value="mt5">MT5</option>
            <option value="mt4">MT4</option>
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Server
          <input name="server" required className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Account number
          <input name="login" required pattern="\d{3,12}" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Password
          <input name="password" type="password" required autoComplete="off" className={field} />
        </label>
        <div className="flex items-end">
          <Button type="submit" size="sm" loading={create.isPending}>
            Add master
          </Button>
        </div>
        {create.error && (
          <p role="alert" className="text-sm text-loss sm:col-span-3">
            {create.error.message}
          </p>
        )}
      </form>
    </Panel>
  );
}

export function Strategies() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const { data } = useQuery({
    queryKey: ['admin', 'strategies'],
    queryFn: () => get('/admin/strategies'),
  });
  const { data: masters } = useQuery({
    queryKey: ['admin', 'masters'],
    queryFn: () => get('/admin/master-accounts'),
  });
  const refresh = () => {
    setEditing(null);
    setCreating(false);
    setConfirm(null);
    qc.invalidateQueries({ queryKey: ['admin'] });
  };
  const status = useMutation({
    mutationFn: ({ id, status: s }) => post(`/admin/strategies/${id}/status`, { status: s }),
    onSuccess: refresh,
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title="Strategies"
        hint="Pausing or retiring a strategy pauses every subscriber. Use a kill switch (Bots) for an emergency."
      >
        <Button size="sm" onClick={() => setCreating(true)}>
          New strategy
        </Button>
      </PageHeader>
      {creating && <CreateStrategy masters={masters?.masters ?? []} onDone={refresh} />}
      {editing && <EditStrategy s={editing} onDone={refresh} />}
      {confirm && (
        <TypedConfirm
          prompt={`${confirm.status === 'retired' ? 'Retire' : 'Pause'} ${confirm.name}? Every subscriber is paused.`}
          expected={confirm.name}
          action={() => post(`/admin/strategies/${confirm._id}/status`, { status: confirm.status })}
          onDone={refresh}
          onCancel={() => setConfirm(null)}
        />
      )}
      <DataTable
        rowKey="_id"
        rows={data?.strategies}
        columns={[
          {
            key: 'name',
            label: 'Strategy',
            render: (s) => (
              <span>
                {s.name}
                <span className="block text-xs text-ink-400">{s.slug}</span>
              </span>
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (s) => <Tag tone={s.status === 'live' ? 'good' : 'warn'}>{s.status}</Tag>,
          },
          { key: 'riskLevel', label: 'Risk', align: 'right' },
          { key: 'copiers', label: 'Copiers', align: 'right' },
          {
            key: 'performanceFeePct',
            label: 'Fee',
            align: 'right',
            render: (s) => `${s.performanceFeePct}%`,
          },
          {
            key: 'price',
            label: 'From',
            align: 'right',
            render: (s) => `$${usd(Math.min(...s.plans.map((p) => p.priceUsdCents)))}`,
          },
          {
            key: 'act',
            label: '',
            render: (s) => (
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>
                  Edit
                </Button>
                {s.status !== 'live' && s.status !== 'retired' && (
                  <Button
                    size="sm"
                    loading={status.isPending && status.variables?.id === s._id}
                    onClick={() => status.mutate({ id: s._id, status: 'live' })}
                  >
                    Publish
                  </Button>
                )}
                {s.status === 'live' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirm({ ...s, status: 'paused' })}
                  >
                    Pause
                  </Button>
                )}
                {s.status === 'paused' && (
                  <Button size="sm" onClick={() => status.mutate({ id: s._id, status: 'live' })}>
                    Resume
                  </Button>
                )}
                {s.status !== 'retired' && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirm({ ...s, status: 'retired' })}
                  >
                    Retire
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
      {status.error && (
        <p role="alert" className="text-loss">
          {status.error.message}
        </p>
      )}
      <Masters />
    </div>
  );
}

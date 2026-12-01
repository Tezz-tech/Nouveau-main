import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, put, patch } from '../../lib/api.js';
import { useAuth } from '../../store/auth.js';
import Button from '../../components/ui/Button.jsx';
import { DataTable, PageHeader, Panel, Tag, field, when } from '../../components/admin/ui.jsx';

const list = (v = []) => v.join(', ');
const codes = (s) =>
  String(s)
    .split(',')
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
const rates = (s) =>
  Object.fromEntries(
    String(s)
      .split(/[\n,]/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split('=').map((x) => x.trim()))
      .map(([k, v]) => [k.toUpperCase(), Number(v)]),
  );

export function Settings() {
  const qc = useQueryClient();
  const role = useAuth((s) => s.user?.role);
  const { data } = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => get('/admin/settings'),
  });
  const save = useMutation({
    mutationFn: (b) => patch('/admin/settings', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'settings'] }),
  });
  const s = data?.settings;
  if (!s) return <p className="text-ink-400">Loading…</p>;
  const locked = role !== 'super_admin';
  const num = (f, k) => Number(f.get(k));
  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        hint="Every change is recorded with the before and after values."
      >
        {locked && <Tag tone="warn">Read only: super admin can change these</Tag>}
      </PageHeader>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save.mutate({
            usdNgnRate: num(f, 'usdNgnRate'),
            fxToUsd: rates(f.get('fx')),
            graceDays: num(f, 'graceDays'),
            renewDaysBefore: num(f, 'renewDaysBefore'),
            retryDays: String(f.get('retryDays'))
              .split(',')
              .map((x) => Number(x.trim()))
              .filter((x) => !Number.isNaN(x) && String(x) !== ''),
            expireAfterPausedDays: num(f, 'expireAfterPausedDays'),
            paymentWindowMinutes: num(f, 'paymentWindowMinutes'),
            feeDueDays: num(f, 'feeDueDays'),
            feePeriodMonths: num(f, 'feePeriodMonths'),
            publicTradesDelayHours: num(f, 'publicTradesDelayHours'),
            recommendedBrokerName: String(f.get('recommendedBrokerName') ?? ''),
            recommendedBrokerUrl: String(f.get('recommendedBrokerUrl') ?? ''),
            botMaxRiskPct: num(f, 'botMaxRiskPct'),
            aiMonthlyCapUsd: num(f, 'aiMonthlyCapUsd'),
            aiPriceInPerMillionUsd: num(f, 'aiPriceInPerMillionUsd'),
            aiPriceOutPerMillionUsd: num(f, 'aiPriceOutPerMillionUsd'),
            regulatorText: f.get('regulatorText'),
            allowedCountries: codes(f.get('allowedCountries')),
            kycRequired: f.get('kycRequired') === 'on',
            maintenanceMode: f.get('maintenanceMode') === 'on',
          });
        }}
      >
        <fieldset disabled={locked} className="space-y-5">
          <Panel title="Exchange rates">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-ink-400">
                Naira per US dollar
                <input
                  name="usdNgnRate"
                  type="number"
                  step="0.01"
                  min="1"
                  defaultValue={s.usdNgnRate}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                US dollars per unit of each account currency (one per line, like EUR=1.08)
                <textarea
                  name="fx"
                  rows={5}
                  defaultValue={Object.entries(s.fxToUsd)
                    .map(([k, v]) => `${k}=${v}`)
                    .join('\n')}
                  className={field}
                />
              </label>
            </div>
            <p className="mt-2 text-xs text-gold-400">
              These are set by hand. Fees in a currency not listed here cannot be charged until it
              is added.
            </p>
          </Panel>
          <Panel title="Public site and broker suggestion">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm text-ink-400">
                Hold back closed trades on the public site (hours)
                <input
                  name="publicTradesDelayHours"
                  type="number"
                  min="0"
                  defaultValue={s.publicTradesDelayHours}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Recommended broker name
                <input
                  name="recommendedBrokerName"
                  defaultValue={s.recommendedBrokerName}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Recommended broker link (https)
                <input
                  name="recommendedBrokerUrl"
                  defaultValue={s.recommendedBrokerUrl}
                  className={field}
                />
              </label>
            </div>
            <p className="mt-2 text-xs text-ink-400">
              The broker is suggested, with a disclosure that it is a suggestion, to people linking
              an account. Leave both empty to show nothing.
            </p>
          </Panel>
          <Panel title="Trading bots and AI">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['botMaxRiskPct', 'Most any bot may risk per trade (%)', '0.1'],
                ['aiMonthlyCapUsd', 'AI budget per month (USD)', '1'],
                ['aiPriceInPerMillionUsd', 'AI price in, per million tokens (USD)', '0.01'],
                ['aiPriceOutPerMillionUsd', 'AI price out, per million tokens (USD)', '0.01'],
              ].map(([name, label, step]) => (
                <label key={name} className="text-sm text-ink-400">
                  {label}
                  <input
                    name={name}
                    type="number"
                    step={step}
                    min="0"
                    defaultValue={s[name]}
                    className={field}
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-gold-400">
              The AI prices are placeholders until you copy the current ones for your model from
              Google&apos;s pricing page. They only drive the spend estimate and the monthly cap;
              when the cap is reached, bots keep trading on their rules alone.
            </p>
          </Panel>
          <Panel title="Billing timing">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm text-ink-400">
                Grace days
                <input
                  name="graceDays"
                  type="number"
                  min="0"
                  defaultValue={s.graceDays}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Renew this many days before the end
                <input
                  name="renewDaysBefore"
                  type="number"
                  min="0"
                  defaultValue={s.renewDaysBefore}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Card retry days (comma separated)
                <input name="retryDays" defaultValue={list(s.retryDays)} className={field} />
              </label>
              <label className="text-sm text-ink-400">
                Expire after paused (days)
                <input
                  name="expireAfterPausedDays"
                  type="number"
                  min="1"
                  defaultValue={s.expireAfterPausedDays}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Payment window (minutes)
                <input
                  name="paymentWindowMinutes"
                  type="number"
                  min="10"
                  defaultValue={s.paymentWindowMinutes}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Fee due after (days)
                <input
                  name="feeDueDays"
                  type="number"
                  min="0"
                  defaultValue={s.feeDueDays}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Fee period (months: 1, 2, 3, 6, 12)
                <input
                  name="feePeriodMonths"
                  type="number"
                  defaultValue={s.feePeriodMonths}
                  className={field}
                />
              </label>
            </div>
          </Panel>
          <Panel title="Platform">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-ink-400 sm:col-span-2">
                Footer text (registration or regulator details)
                <input
                  name="regulatorText"
                  maxLength={400}
                  defaultValue={s.regulatorText}
                  className={field}
                />
              </label>
              <label className="text-sm text-ink-400">
                Allowed countries (codes; blank = everyone; not yet enforced)
                <input
                  name="allowedCountries"
                  defaultValue={list(s.allowedCountries)}
                  className={field}
                />
              </label>
              <div className="space-y-2 text-sm text-ink-100">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="kycRequired" defaultChecked={s.kycRequired} />{' '}
                  Identity must be verified before subscribing
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="maintenanceMode"
                    defaultChecked={s.maintenanceMode}
                  />{' '}
                  Maintenance mode (customers see a notice)
                </label>
              </div>
            </div>
          </Panel>
          {!locked && (
            <div className="flex items-center gap-3">
              <Button type="submit" loading={save.isPending}>
                Save settings
              </Button>
              {save.isSuccess && <span className="text-sm text-profit">Saved</span>}
              {save.error && (
                <span role="alert" className="text-sm text-loss">
                  {save.error.details?.[0]?.message ?? save.error.message}
                </span>
              )}
            </div>
          )}
        </fieldset>
      </form>
    </div>
  );
}

const DOCS = [
  ['terms', 'Terms of use'],
  ['privacy', 'Privacy policy'],
  ['refunds', 'Refund policy'],
  ['risk-disclosure', 'Risk disclosure'],
  ['predictions-disclaimer', 'Predictions disclaimer'],
];

export function Content() {
  const role = useAuth((s) => s.user?.role);
  const [doc, setDoc] = useState('terms');
  const [text, setText] = useState(null);
  const [reason, setReason] = useState('');
  const { data } = useQuery({
    queryKey: ['content', doc],
    queryFn: () => get(`/public/content/${doc}`),
  });
  const save = useMutation({
    mutationFn: () =>
      put(`/admin/content/${doc}`, { markdown: text ?? data.markdown ?? '', reason }),
    onSuccess: () => setReason(''),
  });
  const shown = text ?? data?.markdown ?? '';
  return (
    <div className="space-y-5">
      <PageHeader
        title="Legal pages"
        hint="Markdown. Until you save one, visitors see the page that shipped with the app. The risk disclosure shown at sign-up is versioned in the code, so changing the wording there needs a new version number."
      >
        {DOCS.map(([k, label]) => (
          <Button
            key={k}
            size="sm"
            variant={doc === k ? 'primary' : 'secondary'}
            onClick={() => {
              setDoc(k);
              setText(null);
            }}
          >
            {label}
          </Button>
        ))}
      </PageHeader>
      <Panel>
        <p className="mb-2 text-sm text-ink-400">
          {data?.markdown == null
            ? 'Using the built-in version. Paste your own below to replace it.'
            : `Last edited ${when(data.updatedAt)}.`}
        </p>
        <textarea
          value={shown}
          onChange={(e) => setText(e.target.value)}
          rows={18}
          disabled={role !== 'super_admin'}
          className={`${field} font-mono`}
          aria-label="Page text"
        />
        {role === 'super_admin' ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-64 flex-1 text-sm text-ink-400">
              Reason for the change
              <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
            </label>
            <Button
              disabled={reason.trim().length < 5 || !shown}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              Publish
            </Button>
          </div>
        ) : (
          <p className="mt-2 text-sm text-ink-400">Only a super admin can edit these pages.</p>
        )}
        {save.isSuccess && <p className="mt-2 text-sm text-profit">Published.</p>}
        {save.error && (
          <p role="alert" className="mt-2 text-sm text-loss">
            {save.error.details?.[0]?.message ?? save.error.message}
          </p>
        )}
      </Panel>
    </div>
  );
}

export function Broadcast() {
  const send = useMutation({ mutationFn: (b) => post('/admin/broadcast', b) });
  const role = useAuth((s) => s.user?.role);
  if (role !== 'super_admin')
    return <p className="text-ink-400">Only a super admin can send announcements.</p>;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Broadcast"
        hint="An in-app notice to a group, with email if you tick it. It cannot be recalled."
      />
      <Panel>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (
              !window.confirm(
                `Send this to ${f.get('audience') === 'all' ? 'everyone' : `all ${f.get('audience')} users`}?`,
              )
            )
              return;
            send.mutate({
              title: f.get('title'),
              body: f.get('body'),
              audience: f.get('audience'),
              email: f.get('email') === 'on',
            });
          }}
        >
          <label className="block text-sm text-ink-400">
            Title
            <input name="title" required minLength={3} maxLength={120} className={field} />
          </label>
          <label className="block text-sm text-ink-400">
            Message
            <textarea
              name="body"
              required
              minLength={3}
              maxLength={1000}
              rows={4}
              className={field}
            />
          </label>
          <label className="block text-sm text-ink-400">
            Audience
            <select name="audience" className={`${field} w-56`}>
              <option value="all">Everyone</option>
              <option value="autopilot">Autopilot users</option>
              <option value="pro">Pro users</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-100">
            <input type="checkbox" name="email" /> Also send by email
          </label>
          <Button type="submit" loading={send.isPending}>
            Send
          </Button>
          {send.isSuccess && (
            <p role="status" className="text-sm text-profit">
              Sent to {send.data.recipients} people.
            </p>
          )}
          {send.error && (
            <p role="alert" className="text-sm text-loss">
              {send.error.details?.[0]?.message ?? send.error.message}
            </p>
          )}
        </form>
      </Panel>
    </div>
  );
}

export function Audit() {
  const role = useAuth((s) => s.user?.role);
  const [f, setF] = useState({ action: '', targetKind: '', targetId: '' });
  const [pages, setPages] = useState([]);
  const qs = new URLSearchParams({
    limit: 50,
    ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)),
  });
  const first = useQuery({
    queryKey: ['admin', 'audit', qs.toString()],
    queryFn: () => get(`/admin/audit?${qs}`),
    enabled: role === 'super_admin',
  });
  const more = useMutation({
    mutationFn: (before) => get(`/admin/audit?${qs}&before=${encodeURIComponent(before)}`),
    onSuccess: (d) => setPages((p) => [...p, d]),
  });
  if (role !== 'super_admin')
    return <p className="text-ink-400">Only a super admin can read the audit log.</p>;
  const all = [first.data, ...pages].filter(Boolean);
  const entries = all.flatMap((p) => p.entries);
  const next = all.at(-1)?.next;
  const set = (k) => (e) => {
    setF({ ...f, [k]: e.target.value });
    setPages([]);
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit log"
        hint="Append-only. Every admin action, subscription change and money event is here."
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-ink-400">
          Action starts with
          <input
            value={f.action}
            onChange={set('action')}
            placeholder="killswitch."
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Target type
          <input
            value={f.targetKind}
            onChange={set('targetKind')}
            placeholder="user"
            className={field}
          />
        </label>
        <label className="text-sm text-ink-400">
          Target id
          <input value={f.targetId} onChange={set('targetId')} className={field} />
        </label>
      </div>
      <DataTable
        rows={entries}
        empty="No entries match."
        columns={[
          { key: 'at', label: 'When', render: (e) => when(e.at) },
          { key: 'actor', label: 'Who', render: (e) => e.actor ?? 'system' },
          { key: 'action', label: 'Action' },
          {
            key: 'target',
            label: 'Target',
            render: (e) => (e.target ? `${e.target.kind} ${String(e.target.id).slice(-8)}` : ''),
          },
          {
            key: 'detail',
            label: 'Details',
            render: (e) => (
              <details>
                <summary className="cursor-pointer text-xs text-ink-400">Show</summary>
                <pre className="mt-1 max-w-md overflow-x-auto whitespace-pre-wrap text-xs text-ink-400">
                  {JSON.stringify({ diff: e.diff, meta: e.meta, ip: e.ip }, null, 1)}
                </pre>
              </details>
            ),
          },
        ]}
      />
      {next && (
        <Button variant="secondary" loading={more.isPending} onClick={() => more.mutate(next)}>
          Older
        </Button>
      )}
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import { PageHeader, Panel } from '../../components/admin/ui.jsx';

const Kpi = ({ label, value, hint }) => (
  <div className="rounded-xl border border-navy-700 bg-navy-900 p-4">
    <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
    <p className="mt-2 font-display text-3xl tabular-nums text-ink-100">{value}</p>
    {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
  </div>
);

export default function Overview() {
  const { data: o, error } = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => get('/admin/overview'),
    refetchInterval: 60_000,
  });
  const { data: bots } = useQuery({
    queryKey: ['admin', 'bots'],
    queryFn: () => get('/admin/bots'),
  });
  const { data: kyc } = useQuery({
    queryKey: ['admin', 'kyc', 'pending'],
    queryFn: () => get('/admin/kyc?status=pending'),
  });
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!o) return <p className="text-ink-400">Loading…</p>;
  const usd = (c) => formatMoney(c, 'USD', { decimals: 0 });
  const down = (bots?.bots ?? []).filter((b) => b.enabled && b.status === 'offline');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        hint="Money is converted to US dollars with the rates set under Settings."
      />
      {(down.length > 0 || bots?.global?.mode !== 'normal' || kyc?.submissions?.length > 0) && (
        <Panel title="Needs attention">
          <ul className="space-y-2 text-sm">
            {bots?.global?.mode && bots.global.mode !== 'normal' && (
              <li className="text-loss">
                The global kill switch is on ({bots.global.mode}).{' '}
                <Link to="/admin/bots" className="underline">
                  Open
                </Link>
              </li>
            )}
            {down.map((b) => (
              <li key={b.id} className="text-loss">
                Bot {b.name} is offline.{' '}
                <Link to="/admin/bots" className="underline">
                  Open
                </Link>
              </li>
            ))}
            {kyc?.submissions?.length > 0 && (
              <li className="text-ink-100">
                {kyc.submissions.length} identity submission
                {kyc.submissions.length === 1 ? '' : 's'} waiting.{' '}
                <Link to="/admin/kyc" className="text-gold-400 underline">
                  Review
                </Link>
              </li>
            )}
          </ul>
        </Panel>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="MRR"
          value={usd(o.mrrUsdCents)}
          hint="Subscriptions only, quarterly spread over 3 months"
        />
        <Kpi label="Active subscriptions" value={o.activeSubscriptions} />
        <Kpi
          label="Assets copied (equity)"
          value={usd(o.aumUsdCents)}
          hint={`${o.connectedAccounts} connected accounts`}
        />
        <Kpi label="Churn, 30 days" value={o.churn30dPct == null ? 'n/a' : `${o.churn30dPct}%`} />
        <Kpi label="Fees issued this month" value={usd(o.feesIssuedUsdCents)} />
        <Kpi label="Fees collected" value={usd(o.feesCollectedUsdCents)} />
        <Kpi
          label="MetaApi accounts"
          value={o.metaApi?.activeAccounts ?? 'n/a'}
          hint={o.metaApi ? `${o.metaApi.idleCandidates} idle` : ''}
        />
        <Kpi
          label="MetaApi est. cost / month"
          value={
            o.metaApi?.costPerAccountConfigured
              ? usd(o.metaApi.estimatedMonthlyCostUsd * 100)
              : 'not set'
          }
          hint="Set METAAPI_COST_PER_ACCOUNT_USD"
        />
      </div>
      {o.unconverted.length > 0 && (
        <p role="status" className="text-sm text-gold-400">
          Not included, no exchange rate set: {o.unconverted.join(', ')}.
        </p>
      )}
      <Panel title="Autopilot and Pro">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className="py-2 pr-4">Signed up as</th>
                <th className="pr-4 text-right">Users</th>
                <th className="pr-4 text-right">Paying (ever)</th>
                <th className="pr-4 text-right">Conversion</th>
                <th className="text-right">Active in 30 days</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(o.userSplit).map(([t, v]) => (
                <tr key={t} className="border-t border-navy-700">
                  <td className="py-3 pr-4 text-ink-100">
                    {t === 'trader' ? 'Trader (Pro)' : 'Non-trader (Autopilot)'}
                  </td>
                  <td className="pr-4 text-right tabular-nums">{v.users}</td>
                  <td className="pr-4 text-right tabular-nums">{v.payers}</td>
                  <td className="pr-4 text-right tabular-nums">{v.conversionPct ?? 'n/a'}%</td>
                  <td className="text-right tabular-nums">{v.retentionPct ?? 'n/a'}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

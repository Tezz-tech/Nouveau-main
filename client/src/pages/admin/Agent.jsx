import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';
import { PageHeader, Panel, Tag, field, when } from '../../components/admin/ui.jsx';
import SymbolPicker from '../../components/admin/SymbolPicker.jsx';

const usd = (v) => (v == null ? '' : `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`);
const KEY = (tier) => ['admin', 'agent', tier];

function Connect({ onDone, tier }) {
  const connect = useMutation({
    mutationFn: (body) => post('/admin/agent/connect', { ...body, tier }),
    onSuccess: onDone,
  });
  return (
    <Panel title={`Connect a demo account (${tier === 'micro' ? 'Micro' : 'Standard'})`}>
      <p className="mb-3 text-sm text-ink-400">
        Create a free MT5 <strong className="text-ink-100">demo</strong> account in US dollars at
        your broker, then enter its details. The password is passed to the connection service once
        and is not stored here.
      </p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          connect.mutate({
            platform: f.get('platform'),
            server: f.get('server'),
            login: f.get('login'),
            password: f.get('password'),
          });
        }}
      >
        <label className="text-sm text-ink-400">
          Platform
          <select name="platform" className={field} defaultValue="mt5">
            <option value="mt5">MT5</option>
            <option value="mt4">MT4</option>
          </select>
        </label>
        <label className="text-sm text-ink-400">
          Server (exactly as the broker shows it)
          <input name="server" required placeholder="Exness-MT5Trial7" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Login (account number)
          <input name="login" required inputMode="numeric" className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Trading password
          <input name="password" type="password" required autoComplete="off" className={field} />
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" loading={connect.isPending}>
            Connect
          </Button>
          {connect.error && (
            <p role="alert" className="mt-2 text-sm text-loss">
              {connect.error.message}
            </p>
          )}
        </div>
      </form>
    </Panel>
  );
}

function Trade({ t, onClose, closing }) {
  return (
    <li className="rounded-lg border border-navy-700 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-2 text-ink-100">
          <Tag tone={t.side === 'buy' ? 'good' : t.side === 'sell' ? 'bad' : 'plain'}>{t.side}</Tag>
          <strong>{t.symbol}</strong>
          {t.lots && <span>{t.lots} lots</span>}
          <Tag tone={t.status === 'open' ? 'warn' : 'plain'}>{t.status}</Tag>
          {t.forced && <Tag>practice trade</Tag>}
          <span className="text-xs text-ink-400">{when(t.at)}</span>
        </p>
        <p className="flex items-center gap-3">
          {t.status === 'open' && (
            <>
              <span className={t.floating < 0 ? 'text-loss' : 'text-profit'}>
                {usd(t.floating)}
              </span>
              <Button size="sm" variant="secondary" loading={closing} onClick={() => onClose(t.id)}>
                Close and learn
              </Button>
            </>
          )}
          {t.status === 'closed' && (
            <span className={t.profit < 0 ? 'text-loss' : 'text-profit'}>{usd(t.profit)}</span>
          )}
        </p>
      </div>
      {t.openPrice && (
        <p className="mt-2 text-xs text-ink-400">
          Entry {t.openPrice} · stop {t.stopLoss} · target {t.takeProfit}
          {t.riskUsd != null && ` · risking ${usd(t.riskUsd)} (${t.riskPct}%)`}
          {t.beSet && ' · stop at break-even or better'}
          {t.added && !t.addOn && ' · added to once'}
          {t.addOn && ' · added to a winner'}
        </p>
      )}
      {t.reasoning && (
        <p className="mt-2 text-ink-100">
          <span className="text-gold-400">Why ({t.confidence}% sure):</span> {t.reasoning}
        </p>
      )}
      {t.note && <p className="mt-1 text-ink-400">{t.note}</p>}
      {t.events?.length > 0 && (
        <p className="mt-1 text-xs text-ink-400">
          Calendar considered: {t.events.slice(0, 4).join(', ')}
        </p>
      )}
      {t.review && (
        <div className="mt-3 rounded-md border border-gold-500/40 p-3">
          <p className="text-gold-400">What it learned ({t.review.outcome.replace('_', ' ')})</p>
          <p className="mt-1 text-ink-400">{t.review.whatHappened}</p>
          <p className="mt-1 text-ink-100">{t.review.lesson}</p>
        </div>
      )}
    </li>
  );
}

export default function Agent() {
  const qc = useQueryClient();
  const [tier, setTier] = useState('standard');
  const [query, setQuery] = useState('');
  const [mustTrade, setMustTrade] = useState(false);
  const { data, error } = useQuery({
    queryKey: KEY(tier),
    queryFn: () => get(`/admin/agent?tier=${tier}`),
    refetchInterval: 15_000,
  });
  // Every market the broker offers. Asked again once the account has connected.
  const symbols =
    useQuery({
      queryKey: ['admin', 'agent-symbols', tier, Boolean(data?.account?.connected)],
      queryFn: () => get(`/admin/agent/symbols?tier=${tier}`),
    }).data?.symbols ??
    data?.symbols ??
    [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'agent'] });
  const store = (d) => qc.setQueryData(KEY(tier), d);
  const run = useMutation({
    // A listed market is sent as it is; anything else typed is read as a request.
    mutationFn: () => {
      const typed = query.trim();
      const market = typed.toUpperCase();
      const what = symbols.includes(market) ? { symbol: market } : { query: typed };
      return post('/admin/agent/run', { ...what, mustTrade, tier });
    },
    onSettled: refresh,
  });
  const scan = useMutation({
    mutationFn: () => post('/admin/agent/scan', { mustTrade, tier }),
    onSettled: refresh,
  });
  const manage = useMutation({
    mutationFn: () => post('/admin/agent/manage', { tier }),
    onSettled: refresh,
  });
  const close = useMutation({
    mutationFn: (id) => post(`/admin/agent/trades/${id}/close`),
    onSuccess: store,
  });
  const auto = useMutation({
    mutationFn: (on) => post('/admin/agent/auto', { auto: on, tier }),
    onSuccess: store,
  });
  const plan = useMutation({
    mutationFn: () => post(`/admin/agent/plan?tier=${tier}`),
    onSuccess: refresh,
  });
  const publish = useMutation({
    mutationFn: () => post(`/admin/agent/publish?tier=${tier}`),
    onSuccess: store,
  });
  const disconnect = useMutation({
    mutationFn: () => post(`/admin/agent/disconnect?tier=${tier}`),
    onSuccess: store,
  });

  if (error) return <p className="text-loss">{error.message}</p>;
  if (!data) return <p className="text-ink-400">Loading…</p>;
  const a = data.account;
  return (
    <div className="space-y-6">
      <PageHeader
        title="AI agent"
        hint="ISI AI reads the market, the economic calendar and its own past lessons, then trades on a demo account only."
      />
      <div role="tablist" className="flex gap-2">
        {data.tiers.map((x) => (
          <button
            key={x.tier}
            type="button"
            role="tab"
            aria-selected={x.tier === tier}
            onClick={() => {
              setTier(x.tier);
              setQuery('');
            }}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              x.tier === tier
                ? 'border-gold-500 text-gold-400'
                : 'border-navy-700 text-ink-400 hover:text-ink-100'
            }`}
          >
            {x.label} {x.tier === 'micro' ? '(small accounts)' : ''}
            {x.published && <span className="ml-2 text-xs text-profit">offered</span>}
          </button>
        ))}
      </div>
      {!a && <Connect onDone={store} tier={tier} />}
      {a && (
        <Panel title="Demo account">
          <p className="flex flex-wrap items-center gap-2 text-sm text-ink-100">
            #{a.login} · {a.server}
            <Tag tone={a.connected ? 'good' : 'warn'}>
              {a.connected ? 'connected' : 'connecting…'}
            </Tag>
            {a.connected && (
              <Tag tone={a.demo ? 'good' : 'bad'}>{a.demo ? 'demo' : 'NOT demo'}</Tag>
            )}
          </p>
          {a.connected && (
            <p className="mt-2 text-sm text-ink-400">
              Balance {usd(a.balance)} · equity {usd(a.equity)}
            </p>
          )}
          {a.error && <p className="mt-2 text-sm text-loss">{a.error}</p>}
          {!a.connected && (
            <p className="mt-2 text-xs text-ink-400">
              The first connection can take a couple of minutes. This page checks again by itself.
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="w-full text-sm text-ink-400 sm:w-72">
              Market
              <SymbolPicker
                symbols={symbols}
                value={query}
                onChange={setQuery}
                className={`w-full ${field}`}
              />
            </div>
            <Button
              disabled={!a.connected || query.trim().length < 2}
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              Let the AI trade now
            </Button>
            <Button
              disabled={!a.connected}
              loading={scan.isPending}
              onClick={() => scan.mutate()}
              variant="secondary"
            >
              Scan all markets
            </Button>
            <Button
              disabled={!a.connected}
              loading={manage.isPending}
              onClick={() => manage.mutate()}
              variant="secondary"
            >
              Look after open trades
            </Button>
          </div>
          {data.limits && (
            <p className="mt-3 text-xs text-ink-400" data-testid="agent-limits">
              Limits kept by the code, not the AI: {data.limits.perTradePct.min}–
              {data.limits.perTradePct.max}% risked per trade
              {data.limits.fixedLots ? ` at ${data.limits.fixedLots} lot` : ''}, at most{' '}
              {data.limits.maxOpen} open, stops for the day after losing{' '}
              {usd(data.limits.dailyLossUsd)}, at most {usd(data.limits.openRiskLimitUsd)} at risk
              at once. Today {usd(data.limits.todayPnlUsd)} · at risk now{' '}
              {usd(data.limits.openRiskUsd)}
            </p>
          )}
          {run.data?.scan && <p className="mt-2 text-sm text-ink-100">{run.data.scan.summary}</p>}
          {run.data?.decision && (
            <p className="mt-2 text-sm text-ink-100">
              {run.data.decision.symbol}: {run.data.decision.note ?? run.data.decision.reasoning}
            </p>
          )}
          {scan.data && (
            <p className="mt-2 text-sm text-ink-100">
              {scan.data.scan.summary}
              {scan.data.scan.skipped.length > 0 && (
                <span className="block text-xs text-ink-400">
                  Left out: {scan.data.scan.skipped.join(' · ')}
                </span>
              )}
            </p>
          )}
          {manage.data && (
            <p className="mt-2 text-xs text-ink-400">
              Stops moved {manage.data.managed.stopsMoved} · closed early{' '}
              {manage.data.managed.exited} · added to winners {manage.data.managed.added}
            </p>
          )}
          <label className="mt-3 flex items-center gap-2 text-sm text-ink-400">
            <input
              type="checkbox"
              checked={mustTrade}
              onChange={(e) => setMustTrade(e.target.checked)}
            />
            Practice trade: the AI must pick buy or sell instead of waiting
          </label>
          <label className="mt-2 flex items-center gap-2 text-sm text-ink-400">
            <input
              type="checkbox"
              checked={data.auto}
              onChange={(e) => auto.mutate(e.target.checked)}
            />
            Scan, trade and look after open trades on its own every 15 minutes
          </label>
          {a.connected && (
            <div className="mt-4 rounded-md border border-gold-500/40 p-3 text-sm">
              {data.strategySlug ? (
                <p className="text-ink-100">
                  Offered to customers as the strategy <strong>{data.strategySlug}</strong>. What
                  the agent trades on this account is copied to subscribers.
                </p>
              ) : (
                <>
                  <p className="text-ink-400">
                    Let customers copy this agent. This turns the account into a copy-trading master
                    and publishes a strategy. MetaApi bills copy trading as a paid option.
                  </p>
                  <Button
                    size="sm"
                    className="mt-2"
                    loading={publish.isPending}
                    onClick={() => publish.mutate()}
                  >
                    Offer the AI as a strategy
                  </Button>
                </>
              )}
              {publish.error && (
                <p role="alert" className="mt-2 text-loss">
                  {publish.error.message}
                </p>
              )}
            </div>
          )}
          {(run.error || scan.error || manage.error || close.error || auto.error) && (
            <p role="alert" className="mt-2 text-sm text-loss">
              {(run.error || scan.error || manage.error || close.error || auto.error).message}
            </p>
          )}
          <button
            type="button"
            className="mt-4 text-xs text-ink-400 underline"
            onClick={() => disconnect.mutate()}
          >
            Disconnect this account
          </button>
        </Panel>
      )}
      {a && (
        <Panel title="Today's plan from the economic calendar">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              disabled={!a.connected}
              loading={plan.isPending}
              onClick={() => plan.mutate()}
            >
              {data.plan ? 'Plan again' : 'Plan the day'}
            </Button>
            {data.plan && (
              <span className="text-xs text-ink-400">
                Written {when(data.plan.at)} using {data.plan.eventsConsidered} calendar events
              </span>
            )}
          </div>
          {plan.error && (
            <p role="alert" className="mt-2 text-sm text-loss">
              {plan.error.message}
            </p>
          )}
          {data.plan && (
            <div className="mt-4 space-y-3 text-sm">
              <p className="text-ink-100">{data.plan.summary}</p>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {data.plan.markets.map((m) => (
                  <li key={m.symbol} className="rounded-lg border border-navy-700 p-3">
                    <p className="flex items-center gap-2 text-ink-100">
                      <strong>{m.symbol}</strong>
                      <Tag tone={m.bias === 'buy' ? 'good' : m.bias === 'sell' ? 'bad' : 'plain'}>
                        {m.bias}
                      </Tag>
                      <span className="text-xs text-ink-400">{m.confidence}%</span>
                    </p>
                    <p className="mt-2 text-ink-400">
                      <span className="text-gold-400">How it would enter:</span> {m.entryPlan}
                    </p>
                    {m.avoid && (
                      <p className="mt-1 text-ink-400">
                        <span className="text-gold-400">Stays out:</span> {m.avoid}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {data.plan.keyEvents.length > 0 && (
                <p className="text-xs text-ink-400">
                  Key events: {data.plan.keyEvents.join(' · ')}
                </p>
              )}
            </div>
          )}
        </Panel>
      )}
      <Panel title="Decisions and trades">
        <p className="mb-3 text-sm text-ink-400">
          Closed {data.record.closed} · won {data.record.won} · result {usd(data.record.profit)}
        </p>
        {data.trades.length === 0 && <p className="text-sm text-ink-400">Nothing yet.</p>}
        <ul className="space-y-3">
          {data.trades.map((t) => (
            <Trade
              key={t.id}
              t={t}
              onClose={close.mutate}
              closing={close.isPending && close.variables === t.id}
            />
          ))}
        </ul>
      </Panel>
      <Panel title="Lessons the agent now follows">
        {data.lessons.length === 0 ? (
          <p className="text-sm text-ink-400">
            None yet. It writes one after each trade closes and reads them before the next.
          </p>
        ) : (
          <ul className="list-disc space-y-2 pl-5 text-sm text-ink-100">
            {data.lessons.map((l, i) => (
              <li key={i}>
                {l.lesson}{' '}
                <span className="text-xs text-ink-400">
                  ({l.symbol} {l.side}, {usd(l.result)})
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, patch } from '../../lib/api.js';
import { timeAgo, useExperienceMode, useMe, useMoney, symbolName } from '../../lib/me.js';
import Button from '../../components/ui/Button.jsx';
import StatusPill from '../../components/ui/StatusPill.jsx';
import Term from '../../components/app/Term.jsx';
import Tour from '../../components/app/Tour.jsx';
import { StoryItem } from '../../components/app/Story.jsx';
import { Confidence, PredictionNote, StatusChip } from '../../components/app/predictions.jsx';
import {
  Alerts,
  EquityChart,
  NextStep,
  Pnl,
  RANGES,
  Stat,
  useSummary,
} from '../../components/app/dashboard.jsx';

const TOUR = [
  {
    target: 'money',
    title: 'Your money',
    text: 'This is the total in your broker accounts right now. It stays with your broker. Nouveau never holds it.',
  },
  {
    target: 'status',
    title: 'What Nouveau is doing',
    text: 'The green dot means we are connected and watching. This line tells you how many strategies are running and when the last trade happened.',
  },
  {
    target: 'controls',
    title: 'You are in control',
    text: 'Pause Nouveau any time to stop new trades. Stopping and disconnecting is always one tap away too.',
  },
  {
    target: 'nav-learn',
    title: 'Learn at your own pace',
    text: 'Short guides explain forex, fees and why losses happen, in plain words.',
  },
];

function ControlButtons({ active }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { data: subs = [] } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const running = subs.filter((s) => s.status === 'active');
  const pause = useMutation({
    mutationFn: () => Promise.all(running.map((s) => post(`/subscriptions/${s.id}/pause`))),
    onSuccess: () => {
      setConfirm(false);
      qc.invalidateQueries();
    },
  });
  if (!active && !running.length) return null;
  return (
    <div data-tour="controls" className="flex flex-wrap items-center gap-3">
      {!confirm ? (
        <Button variant="secondary" onClick={() => setConfirm(true)}>
          Pause Nouveau
        </Button>
      ) : (
        <div
          role="alertdialog"
          aria-label="Pause Nouveau"
          className="rounded-lg border border-navy-700 p-4 text-sm"
        >
          <p className="max-w-md text-ink-100">
            Nouveau will stop placing new trades on your account. Trades that are already open stay
            open unless the strategy says otherwise, and you can restart any time.
          </p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" loading={pause.isPending} onClick={() => pause.mutate()}>
              Yes, pause
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              Keep trading
            </Button>
          </div>
          {pause.error && (
            <p role="alert" className="mt-2 text-loss">
              {pause.error.message}
            </p>
          )}
        </div>
      )}
      <Link
        to="/app/accounts"
        className="text-sm text-ink-400 underline underline-offset-2 hover:text-ink-100"
      >
        Stop and disconnect
      </Link>
    </div>
  );
}

function AutopilotHome() {
  const [range, setRange] = useState('30d');
  const { data: s } = useSummary(range);
  const { data: me } = useMe();
  const qc = useQueryClient();
  const { money } = useMoney();
  const { data: subs = [] } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const { data: feed } = useQuery({
    queryKey: ['activity', 'home'],
    queryFn: () => get('/me/activity?limit=4'),
  });
  const tourDone = useMutation({
    mutationFn: () => patch('/me/onboarding', { tourSeen: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });

  if (!s) return <p className="text-ink-400">Loading…</p>;
  const hasMoney = s.accounts.connected > 0;

  return (
    <div className="space-y-6">
      <Alerts alerts={s.alerts} />
      <NextStep accounts={s.accounts} subs={subs} />

      <section
        aria-labelledby="money-h"
        className="rounded-xl border border-navy-700 bg-navy-900 p-6"
      >
        <div data-tour="money">
          <h1 id="money-h" className="text-sm uppercase tracking-wider text-ink-400">
            Your money
          </h1>
          <p className="mt-2 font-display text-5xl tabular-nums text-ink-100">{money(s.equity)}</p>
          {hasMoney && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-400">
              This month <Pnl value={s.monthPnl} />
            </p>
          )}
        </div>
        {s.unconverted.length > 0 && (
          <p role="status" className="mt-3 text-xs text-ink-400">
            Part of your balance ({s.unconverted.join(', ')}) is not shown because we cannot convert
            it yet.
          </p>
        )}
        <div className="mt-6">
          <EquityChart
            series={s.series}
            range={range}
            onRange={setRange}
            ranges={RANGES}
            label="Your money over time"
          />
        </div>
      </section>

      {hasMoney && (
        <section
          data-tour="status"
          className="flex flex-wrap items-center gap-3 text-sm text-ink-400"
        >
          <StatusPill tone={s.activeStrategies ? 'live' : 'paused'}>
            {s.activeStrategies ? 'Nouveau is trading for you' : 'Nouveau is not trading right now'}
          </StatusPill>
          <span>
            {s.activeStrategies} {s.activeStrategies === 1 ? 'strategy' : 'strategies'} active
            {s.lastTradeAt ? ` · last trade ${timeAgo(s.lastTradeAt)}` : ' · no trades yet'}
          </span>
        </section>
      )}

      <ControlButtons active={s.activeStrategies > 0} />

      {feed?.weekly && feed.weekly.trades > 0 && (
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <h2 className="font-display text-xl text-ink-100">Your week</h2>
          <p className="mt-2 text-sm text-ink-400">
            {feed.weekly.trades} trade{feed.weekly.trades === 1 ? '' : 's'} closed,{' '}
            {feed.weekly.wins} made money. Net: <Pnl value={feed.weekly.net} />
          </p>
        </section>
      )}

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl text-ink-100">What happened lately</h2>
          <Link to="/app/activity" className="text-sm text-gold-400 underline underline-offset-2">
            See all
          </Link>
        </div>
        {feed?.items.length ? (
          <ul className="mt-2">
            {feed.items.map((t) => (
              <StoryItem key={t.id} t={t} />
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-ink-400">
            Nothing yet. When a strategy places a trade for you, you will read about it here in
            plain words.
          </p>
        )}
      </section>

      <p className="text-xs text-ink-400">
        Terms like <Term id="drawdown" /> and <Term id="performance_fee" /> are tap-to-explain.
      </p>

      {me && !me.onboarding.tourSeen && hasMoney && (
        <Tour steps={TOUR} onDone={() => tourDone.mutate()} />
      )}
    </div>
  );
}

function ProDashboard() {
  const [range, setRange] = useState('30d');
  const { data: s } = useSummary(range);
  const { money } = useMoney();
  const { data: subs = [] } = useQuery({
    queryKey: ['subs'],
    queryFn: () => get('/subscriptions').then((d) => d.subscriptions),
  });
  const { data: stats } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => get('/me/analytics').then((d) => d.strategies),
  });
  // Predictions can be off, or need the disclaimer first: the widget simply stays away then.
  const { data: preds } = useQuery({
    queryKey: ['pred', 'list', 'widget'],
    queryFn: () => get('/predictions?limit=3'),
    retry: false,
  });
  const { data: feed } = useQuery({
    queryKey: ['activity', 'pro'],
    queryFn: () => get('/me/activity?limit=50'),
  });
  if (!s) return <p className="text-ink-400">Loading…</p>;
  const open = (feed?.items ?? []).filter((t) => t.status === 'open');
  const live = (stats ?? []).filter((x) => x.trades > 0);

  if (!s.accounts.total)
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-7">
          <p className="text-sm uppercase tracking-widest text-gold-500">Nouveau Pro</p>
          <h1 className="font-display text-3xl text-ink-100">Welcome to Nouveau</h1>
          <p className="max-w-xl text-ink-400">
            Start with free AI predictions or browse strategies. You do not need to connect a broker
            account unless you decide to copy a strategy.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/app/predictions"
              className="inline-flex min-h-11 items-center rounded-md bg-gold-fill px-5 text-sm font-medium text-on-gold"
            >
              Explore free predictions
            </Link>
            <Link
              to="/app/strategies"
              className="inline-flex min-h-11 items-center rounded-md border border-navy-700 px-5 text-sm text-ink-100 hover:border-gold-500/50"
            >
              Browse strategies
            </Link>
          </div>
          <Link
            to="/app/accounts"
            className="text-sm text-ink-400 underline underline-offset-2 hover:text-ink-100"
          >
            Connect a broker account (optional)
          </Link>
        </section>
      </div>
    );

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Dashboard</h1>
      <Alerts alerts={s.alerts} />
      <NextStep accounts={s.accounts} subs={subs} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Balance">{money(s.balance)}</Stat>
        <Stat label="Equity" hint="Including open trades">
          {money(s.equity)}
        </Stat>
        <Stat label="This month" hint="Closed trades">
          <Pnl value={s.monthPnl} />
        </Stat>
        <Stat label="Floating" hint={`${s.openPositions} open`}>
          <Pnl value={s.openPnl} />
        </Stat>
        <Stat label="Strategies">{s.activeStrategies}</Stat>
      </div>

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-xl text-ink-100">Equity</h2>
        <div className="mt-3">
          <EquityChart
            series={s.series}
            range={range}
            onRange={setRange}
            ranges={[
              ['7d', '7D'],
              ['30d', '30D'],
              ['90d', '90D'],
              ['all', 'All'],
            ]}
            label="Equity across your accounts"
          />
        </div>
        {s.unconverted.length > 0 && (
          <p className="mt-3 text-xs text-ink-400">
            Not converted (no rate set): {s.unconverted.join(', ')}.
          </p>
        )}
      </section>

      <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl text-ink-100">Strategy performance</h2>
          <Link to="/app/analytics" className="text-sm text-gold-400 underline underline-offset-2">
            Full analytics
          </Link>
        </div>
        {live.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Results per strategy, closed trades only</caption>
              <thead className="text-xs uppercase tracking-wider text-ink-400">
                <tr>
                  <th className="py-2 pr-4">Strategy</th>
                  <th className="pr-4 text-right">Trades</th>
                  <th className="pr-4 text-right">Win rate</th>
                  <th className="pr-4 text-right">Profit factor</th>
                  <th className="text-right">Net</th>
                </tr>
              </thead>
              <tbody>
                {live.map((x) => (
                  <tr key={x.subscriptionId} className="border-t border-navy-700">
                    <td className="py-3 pr-4 text-ink-100">{x.strategy.name}</td>
                    <td className="pr-4 text-right tabular-nums">{x.trades}</td>
                    <td className="pr-4 text-right tabular-nums">{x.winRatePct}%</td>
                    <td className="pr-4 text-right tabular-nums">{x.profitFactor ?? 'n/a'}</td>
                    <td className="text-right">
                      <Pnl value={x.net} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-ink-400">Results appear after your first closed trade.</p>
        )}
      </section>

      {preds?.items?.length > 0 && (
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl text-ink-100">Latest predictions</h2>
            <Link
              to="/app/predictions"
              className="text-sm text-gold-400 underline underline-offset-2"
            >
              All predictions
            </Link>
          </div>
          <ul className="mt-2 divide-y divide-navy-700 text-sm">
            {preds.items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <Link
                  to={`/app/predictions/${p.id}`}
                  className="text-ink-100 underline-offset-2 hover:underline"
                >
                  {p.symbol} {p.direction === 'buy' ? '▲ Buy' : '▼ Sell'}{' '}
                  <span className="text-ink-400">{p.timeframe}</span>
                </Link>
                <span className="flex items-center gap-3">
                  <Confidence value={p.confidence} />
                  <StatusChip status={p.status} resolved={p.resolved} />
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <PredictionNote />
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <h2 className="font-display text-xl text-ink-100">Open positions</h2>
          {open.length ? (
            <ul className="mt-2 divide-y divide-navy-700 text-sm">
              {open.map((t) => (
                <li key={t.id} className="flex justify-between gap-3 py-2">
                  <span className="text-ink-100">
                    {t.side.toUpperCase()} {t.symbol}{' '}
                    <span className="text-ink-400">{t.volume} lots</span>
                  </span>
                  <span className="text-ink-400">{t.strategy?.name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink-400">No open positions.</p>
          )}
        </section>
        <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl text-ink-100">Live trade feed</h2>
            <Link to="/app/activity" className="text-sm text-gold-400 underline underline-offset-2">
              All
            </Link>
          </div>
          {feed?.items.length ? (
            <ul className="mt-2 divide-y divide-navy-700 text-sm">
              {feed.items.slice(0, 8).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="text-ink-100">
                    {t.status === 'open' ? 'Opened' : 'Closed'} {t.side} {symbolName(t.symbol)}
                  </span>
                  {t.status === 'closed' ? (
                    <Pnl value={t.netDisplay} />
                  ) : (
                    <span className="text-ink-400">open</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink-400">Trades appear here as they happen.</p>
          )}
        </section>
      </div>
    </div>
  );
}

export default function Home() {
  const mode = useExperienceMode();
  return mode === 'pro' ? <ProDashboard /> : <AutopilotHome />;
}

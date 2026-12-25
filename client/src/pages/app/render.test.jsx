import { describe, it, expect, beforeAll, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRecorder } from '../../test/a11y.js';
import { StaticRouter } from 'react-router-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Routes, Route } from 'react-router-dom';
import { CURRENT_DISCLOSURES } from '@nouveau/shared/experience';

// React.lazy cannot resolve inside renderToString, so charts render as nothing here.
vi.mock('react', async (orig) => ({ ...(await orig()), lazy: () => () => null }));

import Home from './Home.jsx';
import AppStrategies from './AppStrategies.jsx';
import AppStrategyDetail from './AppStrategyDetail.jsx';
import Subscriptions from './Subscriptions.jsx';
import Activity from './Activity.jsx';
import Analytics from './Analytics.jsx';
import Settings from './Settings.jsx';
import Referrals from './Referrals.jsx';
import Notifications from './Notifications.jsx';
import Me from './Me.jsx';
import Onboarding from './onboarding/Onboarding.jsx';

/**
 * Smoke tests: each screen renders, in both modes, from realistic data, without throwing. They
 * catch the common failures (a missing field, a wrong import, a hook used wrongly). They do not
 * replace looking at the screens in a browser.
 */
beforeAll(() => {
  globalThis.window = { location: { origin: 'https://nouveau.test' } };
});

const strategy = {
  id: 's1',
  slug: 'gold-steady',
  name: 'Gold Steady',
  tagline: 'Patient gold trades',
  whatItDoes: 'Trades gold on the hourly chart.',
  badMonth: 'In March 2025 it lost 4.8%.',
  riskLevel: 2,
  markets: ['XAUUSD'],
  status: 'live',
  copiers: 12,
  performanceFeePct: 25,
  minAccountBalanceUsdCents: 30000,
  plans: [
    { interval: 'monthly', priceUsdCents: 2900 },
    { interval: 'quarterly', priceUsdCents: 7500 },
  ],
  recommendedMultiplier: { min: 0.5, max: 2, default: 1 },
  onPause: 'leave_open',
  stats: {
    totalReturnPct: 40,
    last12MonthsReturnPct: 18.2,
    maxDrawdownPct: 9.1,
    winRatePct: 61,
    profitFactor: 1.7,
    trades: 420,
    bestMonth: { year: 2025, month: 4, pct: 6.1 },
    worstMonth: { year: 2025, month: 2, pct: -4.8 },
    equity: [
      { t: 1_700_000_000, v: 100 },
      { t: 1_700_086_400, v: 103 },
    ],
  },
};

const trade = (over) => ({
  id: 't1',
  strategy: { id: 's1', name: 'Gold Steady' },
  account: 'a1',
  symbol: 'XAUUSD',
  side: 'buy',
  volume: 0.1,
  openTime: '2026-03-10T10:42:00Z',
  closeTime: '2026-03-10T13:05:00Z',
  openPrice: 2000,
  closePrice: 2010,
  status: 'closed',
  net: 1000,
  currency: 'USD',
  netDisplay: 1_600_000,
  eventAt: '2026-03-10T13:05:00Z',
  ...over,
});

const me = (over = {}, onboarding = {}) => ({
  id: 'u1',
  name: 'Ada Obi',
  email: 'ada@example.com',
  emailVerified: true,
  country: 'NG',
  role: 'user',
  userType: 'non_trader',
  experienceMode: 'autopilot',
  twoFactorEnabled: false,
  displayCurrency: 'NGN',
  emailNotifications: true,
  referralCode: 'ABC123',
  onboarding: {
    markets: [],
    tourSeen: true,
    completed: true,
    goal: 'steady',
    amount: 50_000_000,
    amountCurrency: 'NGN',
    riskResult: 'medium',
    ...onboarding,
  },
  disclosures: { risk: { accepted: CURRENT_DISCLOSURES.risk, current: CURRENT_DISCLOSURES.risk } },
  ...over,
});

const summary = {
  currency: 'NGN',
  unconverted: [],
  accounts: { total: 1, connected: 1 },
  balance: 150_000_000,
  equity: 151_000_000,
  monthPnl: 2_500_000,
  rangePnl: 2_500_000,
  openPnl: -100_000,
  openPositions: 1,
  activeStrategies: 1,
  lastTradeAt: new Date().toISOString(),
  series: [
    { t: 1_700_000_000, v: 140_000_000 },
    { t: 1_700_086_400, v: 151_000_000 },
  ],
  alerts: [
    { type: 'fee_due', statementId: 'f1', dueAt: '2026-04-01T00:00:00Z' },
    { type: 'account_disconnected', accountId: 'a1', login: '123456' },
  ],
};

const sub = {
  id: 'sub1',
  strategy: 's1',
  tradingAccount: 'a1',
  plan: 'monthly',
  status: 'active',
  risk: { multiplier: 1, symbolFilter: [] },
  currentPeriodEnd: '2026-04-10T00:00:00Z',
  autoRenew: true,
};
const account = {
  id: 'a1',
  platform: 'mt5',
  server: 'Broker-Live',
  login: '123456',
  brokerName: 'Broker',
  connectionState: 'connected',
  balance: 100_000,
  equity: 100_000,
  currency: 'USD',
};

function page(element, { user = me(), path = '/', route = '/' } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['me'], user);
  qc.setQueryData(['strategies'], [strategy]);
  qc.setQueryData(['strategy', 'gold-steady'], strategy);
  qc.setQueryData(['subs'], [sub]);
  qc.setQueryData(['accounts'], [account]);
  for (const r of ['7d', '30d', '90d', 'all']) qc.setQueryData(['summary', r], summary);
  qc.setQueryData(['activity', 'home'], {
    items: [trade({}), trade({ id: 't2', status: 'open', closeTime: undefined })],
    weekly: { trades: 5, wins: 3, net: 3_000_000, best: 2_000_000 },
  });
  qc.setQueryData(['activity', 'pro'], { items: [trade({}), trade({ id: 't2', status: 'open' })] });
  qc.setQueryData(['activity', 'all'], {
    pages: [
      {
        items: [trade({}), trade({ id: 't2', status: 'open', closeTime: undefined })],
        weekly: { trades: 5, wins: 3, net: 3_000_000, best: 2_000_000 },
        next: null,
      },
    ],
    pageParams: [null],
  });
  qc.setQueryData(
    ['analytics'],
    [
      {
        subscriptionId: 'sub1',
        strategy: { id: 's1', name: 'Gold Steady', slug: 'gold-steady' },
        status: 'active',
        currency: 'USD',
        trades: 12,
        winRatePct: 58.3,
        profitFactor: 1.6,
        net: 12_000,
        avgTrade: 1_000,
        best: 5_000,
        worst: -3_000,
        maxDrawdown: 4_000,
        sharpe: null,
      },
    ],
  );
  qc.setQueryData(['billing'], {
    usdNgnRate: 1600,
    payCurrencies: ['usdttrc20'],
    methods: [],
    payments: [],
  });
  qc.setQueryData(['notifications'], {
    unread: 1,
    notifications: [
      {
        id: 'n1',
        type: 'fee.issued',
        title: 'Fee ready',
        body: 'Pay it',
        read: false,
        createdAt: new Date().toISOString(),
        data: { statementId: 'f1' },
      },
    ],
  });
  qc.setQueryData(['referrals'], {
    code: 'ABC123',
    referred: [{ name: 'Chidi O.', joinedAt: '2026-03-01T00:00:00Z', subscribed: false }],
  });
  qc.setQueryData(
    ['sessions'],
    [
      {
        id: 'x',
        userAgent: 'Chrome',
        ip: '1.2.3.4',
        createdAt: '2026-03-01T00:00:00Z',
        current: true,
      },
    ],
  );
  const html = renderToString(
    <QueryClientProvider client={qc}>
      <StaticRouter location={path}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </StaticRouter>
    </QueryClientProvider>,
  );
  // React separates adjacent text with comments; remove them so assertions read like the page.
  const clean = html.replaceAll('<!-- -->', '');
  recorder.note(expect.getState().currentTestName, clean);
  return clean;
}

const pro = me({ experienceMode: 'pro', userType: 'trader' });

const recorder = createRecorder();

describe('Pro', () => {
  it('home is a dense dashboard with open positions and analytics', () => {
    const html = page(<Home />, { user: pro });
    expect(html).toContain('Open positions');
    expect(html).toContain('Strategy performance');
    expect(html).toContain('Live trade feed');
    expect(html).not.toContain('Pause Nouveau');
  });
  it('strategies are a comparison table, with terms left as plain words', () => {
    const html = page(<AppStrategies />, { user: pro });
    expect(html).toContain('<table');
    expect(html).toContain('Max DD');
    expect(html).not.toContain('Suggested for you');
  });
  it('activity is a table', () => {
    expect(page(<Activity />, { user: pro })).toContain('<table');
  });
  it('the strategy page gives the individual risk controls', () => {
    const html = page(<AppStrategyDetail />, {
      user: pro,
      path: '/strategies/gold-steady',
      route: '/strategies/:slug',
    });
    expect(html).toContain('Max risk per trade');
    expect(html).toContain('Only copy these markets');
    expect(html).not.toContain('role="tooltip"');
  });
  it('analytics shows the figures', () => {
    const html = page(<Analytics />, { user: pro });
    expect(html).toContain('58.3%');
    expect(html).toContain('Gold Steady');
  });
});

describe('shared screens', () => {
  it.each([
    ['subscriptions', <Subscriptions key="Subscriptions" />, 'My strategies'],
    ['settings', <Settings key="Settings" />, 'Preferences'],
    ['referrals', <Referrals key="Referrals" />, 'WhatsApp'],
    ['notifications', <Notifications key="Notifications" />, 'Fee ready'],
    ['me', <Me key="Me" />, 'Billing'],
  ])('%s renders', (_name, el, text) => {
    expect(page(el, { user: pro })).toContain(text);
  });
  it('settings keeps the single account experience and security options', () => {
    const html = page(<Settings />, { user: pro });
    expect(html).toContain('Pro experience');
    expect(html).not.toContain('Autopilot');
    expect(html).toContain('Set up two-step sign-in');
    expect(html).toContain('Close my account');
  });
});

describe('first visit', () => {
  const at = (user = pro) =>
    page(<Onboarding />, {
      user: { ...user, onboarding: { ...user.onboarding, completed: false } },
    });
  it('welcomes users and keeps only the required disclosure setup', () => {
    const html = at();
    expect(html).toContain('Your account is ready');
    expect(html).toContain('free AI predictions');
    expect(html).toContain('Go to your dashboard');
    expect(html).not.toContain('What do you want your money to do?');
    expect(html).not.toContain('Connect your broker account');
  });
});

describe('accessibility (automated)', () => {
  it('no screen rendered above has an axe violation', async () => {
    expect(recorder.count()).toBeGreaterThan(5);
    const found = await recorder.violations();
    // Print what is wrong, with a snippet of the markup, so a failure is easy to fix.
    expect(found, JSON.stringify(found, null, 2)).toEqual([]);
  }, 60_000);
});

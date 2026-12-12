import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRecorder } from '../test/a11y.js';
import { StaticRouter } from 'react-router-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Routes, Route } from 'react-router-dom';

// The auth store reads its initial state when rendered on the server, so tests swap in a simple one.
const auth = vi.hoisted(() => ({ state: {} }));
vi.mock('../store/auth.js', () => ({
  useAuth: Object.assign((sel) => (sel ? sel(auth.state) : auth.state), {
    setState: (s) => {
      auth.state = s;
    },
    getState: () => auth.state,
  }),
}));

// React.lazy cannot resolve inside renderToString, so charts render as nothing here.
vi.mock('react', async (orig) => ({ ...(await orig()), lazy: () => () => null }));

import { useAuth } from '../store/auth.js';
import Feed from './app/predictions/Feed.jsx';
import Detail from './app/predictions/Detail.jsx';
import Watchlist from './app/predictions/Watchlist.jsx';
import { ProTrackRecord, Methodology } from './app/predictions/TrackRecord.jsx';
import Verify from './app/Verify.jsx';
import Overview from './admin/Overview.jsx';
import { Users } from './admin/Users.jsx';
import Bots from './admin/Bots.jsx';
import PredictionsAdmin from './admin/PredictionsAdmin.jsx';
import { Settings, Content, Audit } from './admin/System.jsx';
import { Fees } from './admin/Money.jsx';
import Review from './admin/Review.jsx';
import { Strategies } from './admin/Catalog.jsx';
import Studio, { Editor, BacktestView } from './admin/Studio.jsx';
import { defaultStrategy, CONDITION_TYPES, describeStrategy } from '@nouveau/shared/strategy';

/**
 * Smoke tests for the predictions and admin screens: each renders from realistic data without
 * throwing, and the safety-relevant wording is present. Not a substitute for looking at them.
 */
const pred = (over = {}) => ({
  id: 'p1',
  bot: 'b1',
  botName: 'Gold bot',
  symbol: 'XAUUSD',
  timeframe: 'H1',
  direction: 'buy',
  confidence: 72,
  publishedAt: '2026-03-10T10:00:00Z',
  validUntil: '2026-03-10T20:00:00Z',
  status: 'tp1_hit',
  resolved: false,
  locked: false,
  entryZone: { from: 2000, to: 2002 },
  stopLoss: 1990,
  takeProfits: [2012, 2023, 2034],
  rationale: 'Pullback into support with momentum turning up.',
  ...over,
});
const summary = (o = {}) => ({
  published: 10,
  graded: 6,
  wins: 4,
  losses: 2,
  expired: 2,
  invalidated: 1,
  open: 1,
  winRatePct: 66.7,
  avgR: 0.8,
  totalR: 4.8,
  bestWinStreak: 3,
  worstLossStreak: 1,
  bySymbol: { XAUUSD: { total: 6, winRatePct: 66.7, avgR: 0.8 } },
  byTimeframe: { H1: { total: 6, winRatePct: 66.7, avgR: 0.8 } },
  byMonth: { '2026-03': { total: 6, winRatePct: 66.7, avgR: 0.8 } },
  ...o,
});
const status = (accepted = true, access = 'full') => ({
  disclaimer: { current: '2026-01', accepted: accepted ? '2026-01' : null },
  plan: { access, priceUsdCents: 1900, previewDelayMinutes: 60, includedWithSubscription: false },
  symbols: ['XAUUSD', 'EURUSD'],
  timeframes: ['H1', 'H4'],
});

function render(element, data, { path = '/', route = '/', role = 'super_admin' } = {}) {
  globalThis.window = { location: { origin: 'https://nouveau.test' } };
  useAuth.setState({ user: { role, email: 'a@b.co' }, status: 'in' });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [k, v] of Object.entries(data)) qc.setQueryData(JSON.parse(k), v);
  const html = renderToString(
    <QueryClientProvider client={qc}>
      <StaticRouter location={path}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </StaticRouter>
    </QueryClientProvider>,
  ).replaceAll('<!-- -->', '');
  recorder.note(expect.getState().currentTestName, html);
  return html;
}
const K = (...k) => JSON.stringify(k);

const recorder = createRecorder();

describe('predictions (Pro)', () => {
  it('asks for the disclaimer before showing anything', () => {
    const html = render(<Feed />, { [K('pred', 'status')]: status(false) });
    expect(html).toContain('Before you see predictions');
    expect(html).toContain('not financial advice');
    expect(html).not.toContain('Gold bot');
  });

  it('shows the feed with live status, confidence and the not-advice note', () => {
    const html = render(<Feed />, {
      [K('pred', 'status')]: status(),
      [K('pred', 'list', 'limit=40')]: {
        access: 'full',
        items: [
          pred(),
          pred({ id: 'p2', status: 'sl_hit', resolved: true, outcome: { resultR: -1 } }),
        ],
      },
      [K('billing')]: { payCurrencies: ['usdttrc20'] },
    });
    expect(html).toContain('XAUUSD');
    expect(html).toContain('TP1 hit');
    expect(html).toContain('Stopped out');
    expect(html).toContain('−1R'.replace('−', '-'));
    expect(html).toContain('Not financial advice');
    expect(html).toContain('Track record');
  });

  it('a preview viewer sees locked cards and the way to get live access', () => {
    const html = render(<Feed />, {
      [K('pred', 'status')]: status(true, 'preview'),
      [K('pred', 'list', 'limit=40')]: {
        access: 'preview',
        items: [
          pred({ locked: true, entryZone: undefined, stopLoss: undefined, takeProfits: undefined }),
        ],
      },
      [K('billing')]: { payCurrencies: ['usdttrc20'] },
    });
    expect(html).toContain('50% confidence or below are free');
    expect(html).toContain('levels are hidden');
    expect(html).toContain('Pay by card');
    expect(html).not.toContain('1990');
  });

  it('the detail page shows levels, the reason and a settled result', () => {
    const html = render(
      <Detail />,
      {
        [K('pred', 'p1')]: pred({
          resolved: true,
          status: 'tp3_hit',
          outcome: { resolvedAt: '2026-03-10T15:00:00Z', resultR: 3, resultPips: 330 },
        }),
        [K('pred', 'p1', 'chart')]: {
          locked: false,
          candles: [{ t: 1, open: 1, high: 2, low: 1, close: 2 }],
        },
      },
      { path: '/predictions/p1', route: '/predictions/:id' },
    );
    expect(html).toContain('Stop loss');
    expect(html).toContain('Pullback into support');
    expect(html).toContain('+3R');
    expect(html).toContain('How we grade');
  });

  it('marks a hand-corrected result as corrected', () => {
    const html = render(
      <Detail />,
      {
        [K('pred', 'p1')]: pred({
          resolved: true,
          status: 'sl_hit',
          overridden: { reason: 'Feed glitch', was: 'tp1_hit' },
          outcome: { resultR: -1, resolvedAt: '2026-03-10T15:00:00Z' },
        }),
      },
      { path: '/predictions/p1', route: '/predictions/:id' },
    );
    expect(html).toContain('corrected this result by hand');
    expect(html).toContain('tp1 hit');
  });

  it('the track record includes every outcome and links to how grading works', () => {
    const rec = { allTime: summary(), last90Days: summary({ wins: 1 }) };
    const html = render(<ProTrackRecord />, {
      [K('pred', 'track')]: rec,
      [K('pred', 'history')]: {
        items: [
          pred({ status: 'sl_hit', resolved: true, outcome: { resultR: -1 } }),
          pred({ id: 'p3', status: 'expired', resolved: true, outcome: { resultR: 0 } }),
        ],
      },
    });
    expect(html).toContain('66.7%');
    expect(html).toContain('Stopped out');
    expect(html).toContain('Expired');
    expect(html).toContain('Withdrawn');
    expect(html).toContain('Past results do not predict');
  });

  it('the methodology states the conservative rule', () => {
    const html = render(<Methodology />, {});
    expect(html).toContain('we count the stop loss');
    expect(html).toContain(
      'graded by the platform, not the bot'.replace(
        'graded by the platform, not the bot',
        'does the grading, not the bot',
      ),
    );
    expect(html).toContain('not financial advice');
  });

  it('the watchlist lists the offered symbols and alert choices', () => {
    const html = render(<Watchlist />, {
      [K('pred', 'status')]: status(),
      [K('pred', 'watchlist')]: {
        symbols: ['XAUUSD'],
        alerts: { newPredictions: true, statusChanges: true, minConfidence: 0, email: false },
      },
    });
    expect(html).toContain('XAUUSD');
    expect(html).toContain('EURUSD');
    expect(html).toContain('New predictions on these symbols');
  });
});

describe('identity check', () => {
  it.each([
    ['none', 'Send for review'],
    ['pending', 'documents are with our team'],
    ['verified', 'You are verified'],
    ['rejected', 'could not verify'],
  ])('shows the right thing for %s', (s, text) => {
    expect(render(<Verify />, { [K('kyc')]: { status: s, reason: 'Blurry photo' } })).toContain(
      text,
    );
  });
});

describe('admin screens', () => {
  it('the overview shows money, attention items and the Autopilot / Pro split', () => {
    const html = render(<Overview />, {
      [K('admin', 'overview')]: {
        mrrUsdCents: 290000,
        activeSubscriptions: 100,
        aumUsdCents: 5_000_000,
        connectedAccounts: 80,
        feesIssuedUsdCents: 40000,
        feesCollectedUsdCents: 30000,
        churn30dPct: 4.5,
        unconverted: ['XTS'],
        metaApi: {
          activeAccounts: 90,
          idleCandidates: 3,
          estimatedMonthlyCostUsd: 0,
          costPerAccountConfigured: false,
        },
        userSplit: {
          trader: { users: 10, payers: 4, conversionPct: 40, retentionPct: 70 },
          non_trader: { users: 20, payers: 5, conversionPct: 25, retentionPct: 50 },
        },
      },
      [K('admin', 'bots')]: {
        bots: [{ id: 'b1', name: 'Gold bot', enabled: true, status: 'offline' }],
        global: { mode: 'halt' },
      },
      [K('admin', 'kyc', 'pending')]: { submissions: [{ id: 'k1' }] },
    });
    expect(html).toContain('MRR');
    expect(html).toContain('$2,900');
    expect(html).toContain('global kill switch is on');
    expect(html).toContain('Bot Gold bot is offline');
    expect(html).toContain('identity submission');
    expect(html).toContain('Not included, no exchange rate set: XTS');
    expect(html).toContain('Non-trader (Autopilot)');
  });

  it('the bots page offers kill switches, health and credential rotation', () => {
    const html = render(<Bots />, {
      [K('admin', 'bots')]: {
        global: { mode: 'normal' },
        bots: [
          {
            id: 'b1',
            name: 'Gold bot',
            strategy: 's1',
            strategyName: 'Gold Steady',
            enabled: true,
            status: 'online',
            keyPrefix: 'nvb_abcd',
            version: '1.0',
            lastHeartbeatAt: '2026-03-10T10:00:00Z',
            control: { mode: 'normal' },
            heartbeat: { openPositions: 1 },
            master: {
              label: 'Gold master',
              currency: 'USD',
              balance: 10000,
              equity: 10120.5,
              floating: 120.5,
            },
          },
        ],
      },
      [K('admin', 'strategies')]: { strategies: [{ _id: 's1', name: 'Gold Steady' }] },
    });
    expect(html).toContain('Global kill switch');
    expect(html).toContain('Halt everything');
    expect(html).toContain('Halt (pauses subscribers)');
    expect(html).toContain('Rotate credentials');
    expect(html).toContain('New bot');
    expect(html).toContain(
      'Master account Gold master: balance 10000 USD, equity 10120.5, floating +120.5',
    );
  });

  it('the predictions admin shows accuracy and lets only a super admin override', () => {
    const data = {
      [K('admin', 'predictions', 'list')]: {
        predictions: [pred({ status: 'sl_hit', resolved: true, outcome: { resultR: -1 } })],
      },
      [K('admin', 'predictions', 'accuracy')]: {
        bots: [
          {
            bot: 'b1',
            name: 'Gold bot',
            published: 10,
            graded: 6,
            winRatePct: 66.7,
            avgR: 0.8,
            losses: 2,
            expired: 2,
            invalidated: 1,
          },
        ],
      },
      [K('admin', 'settings')]: {
        settings: {
          predictionsEnabled: true,
          predictionsIncludedWithSubscription: false,
          predictionsMonthlyUsdCents: 1900,
          predictionsPreviewDelayMinutes: 60,
          predictionsSymbols: ['XAUUSD'],
          predictionsTimeframes: ['H1'],
          predictionsBlockedCountries: [],
        },
      },
    };
    expect(render(<PredictionsAdmin />, data)).toContain('Override');
    expect(render(<PredictionsAdmin />, data, { role: 'admin' })).not.toContain('>Override<');
    expect(render(<PredictionsAdmin />, data)).toContain('Accuracy by bot');
  });

  it('settings show the rates and warn that they are set by hand', () => {
    const html = render(<Settings />, {
      [K('admin', 'settings')]: {
        settings: {
          usdNgnRate: 1600,
          fxToUsd: { USD: 1, EUR: 1.08 },
          graceDays: 3,
          renewDaysBefore: 3,
          retryDays: [1, 2],
          expireAfterPausedDays: 30,
          paymentWindowMinutes: 60,
          feeDueDays: 7,
          feePeriodMonths: 1,
          regulatorText: '',
          allowedCountries: [],
          kycRequired: false,
          maintenanceMode: false,
        },
      },
    });
    expect(html).toContain('EUR=1.08');
    expect(html).toContain('set by hand');
    expect(html).toContain('Maintenance mode');
  });

  it('the audit log and legal pages refuse everyone but a super admin', () => {
    expect(render(<Audit />, {}, { role: 'admin' })).toContain('Only a super admin');
    expect(
      render(<Audit />, { [K('admin', 'audit', 'limit=50')]: { entries: [], next: null } }),
    ).toContain('Audit log');
    expect(
      render(<Content />, { [K('content', 'terms')]: { markdown: null } }, { role: 'admin' }),
    ).toContain('Only a super admin can edit');
  });

  it.each([
    [
      'users',
      <Users key="Users" />,
      {
        [K('admin', 'users', 'page=1&limit=25')]: {
          total: 1,
          users: [
            {
              id: 'u1',
              name: 'Ada',
              email: 'a@b.co',
              country: 'NG',
              experienceMode: 'pro',
              status: 'active',
              kycStatus: 'none',
              createdAt: '2026-03-01T00:00:00Z',
            },
          ],
        },
      },
      'Ada',
    ],
    [
      'fees',
      <Fees key="Fees" />,
      {
        [K('admin', 'fees', 'due')]: {
          statements: [
            {
              id: 'f1',
              user: 'abcdef123456',
              period: '2026-03',
              currency: 'USD',
              periodNet: 100,
              fee: 25,
              amountDue: 25,
              status: 'due',
              collectionNote: 'no_rate',
            },
          ],
        },
      },
      'no_rate',
    ],
    [
      'kyc',
      <Review key="Review" />,
      {
        [K('admin', 'kyc', 'pending')]: {
          submissions: [
            {
              id: 'k1',
              user: { id: 'u', name: 'Ada', email: 'a@b.co' },
              idType: 'passport',
              files: 2,
              createdAt: '2026-03-01T00:00:00Z',
            },
          ],
        },
      },
      'Passport',
    ],
    [
      'strategies',
      <Strategies key="Strategies" />,
      {
        [K('admin', 'strategies')]: {
          strategies: [
            {
              _id: 's1',
              name: 'Gold Steady',
              slug: 'gold-steady',
              status: 'live',
              riskLevel: 2,
              copiers: 3,
              performanceFeePct: 25,
              plans: [{ interval: 'monthly', priceUsdCents: 2900 }],
            },
          ],
        },
        [K('admin', 'masters')]: { masters: [] },
      },
      'Gold Steady',
    ],
  ])('%s renders its rows', (_n, el, data, text) => {
    expect(render(el, data)).toContain(text);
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

describe('strategy studio', () => {
  const meta = {
    symbols: ['XAUUSD', 'EURUSD'],
    timeframes: ['M15', 'H1', 'H4'],
    maxRiskPct: 1,
    conditions: CONDITION_TYPES,
    template: defaultStrategy(),
  };
  const result = {
    symbol: 'XAUUSD',
    timeframe: 'H1',
    bars: 2000,
    source: 'mock',
    costPips: 3,
    trades: 12,
    winRatePct: 58.3,
    avgR: 0.4,
    profitFactor: 1.6,
    maxDrawdownPct: 4.2,
    longestLosingRun: 3,
    outOfSample: { trades: 4, avgR: 0.1 },
    curve: [
      { t: 1, v: 10000 },
      { t: 2, v: 10100 },
      { t: 3, v: 10050 },
    ],
    warnings: [
      'Only 12 trades. Fewer than about 30 cannot tell luck from skill; test a longer period.',
    ],
  };

  it('lists strategies and says Every bot starts in paper mode', () => {
    const def = defaultStrategy();
    const html = render(<Studio />, {
      [K('admin', 'studio', 'meta')]: meta,
      [K('admin', 'studio', 'defs')]: {
        defs: [
          {
            id: 'd1',
            name: 'Gold pullback',
            symbol: 'XAUUSD',
            timeframe: 'H1',
            revision: 2,
            status: 'approved',
            def,
          },
        ],
      },
      [K('admin', 'bots')]: {
        bots: [{ id: 'b1', name: 'Gold bot', mode: 'paper', strategyDef: 'd1', status: 'online' }],
        global: { mode: 'normal' },
      },
    });
    expect(html).toContain('Gold pullback');
    expect(html).toContain('Every bot starts in paper mode');
    expect(html).toContain('Places no orders');
    expect(html).toContain('Switch to demo');
  });

  it('only a super admin can switch a bot to demo or live', () => {
    const data = {
      [K('admin', 'studio', 'meta')]: meta,
      [K('admin', 'studio', 'defs')]: { defs: [] },
      [K('admin', 'bots')]: { bots: [{ id: 'b1', name: 'Gold bot', mode: 'paper' }], global: {} },
    };
    expect(render(<Studio />, data, { role: 'admin' })).not.toContain('Switch to live');
    expect(render(<Studio />, data, { role: 'admin' })).toContain('Only a super admin');
  });

  it('the editor shows rules, the AI limits, an honest test result and its warnings', () => {
    const def = defaultStrategy();
    const html = render(
      <Editor
        meta={meta}
        initial={{
          id: 'd1',
          def,
          status: 'draft',
          revision: 1,
          summary: describeStrategy(def),
          backtest: { summary: result },
          backtestCurrent: true,
        }}
      />,
      {},
    );
    expect(html).toContain('Buy when');
    expect(html).toContain('Sell when');
    expect(html).toContain('can never open a trade the rules did not fire');
    expect(html).toContain('What these rules say, in words');
    expect(html).toContain('Fewer than about 30');
    expect(html).toContain('Past results do not predict future ones');
    expect(html).toContain('Approve for bots');
  });

  it('a test on simulated prices says so, and an empty result renders nothing', () => {
    expect(
      render(
        <BacktestView result={{ ...result, warnings: ['This ran on simulated prices'] }} />,
        {},
      ),
    ).toContain('simulated prices');
    expect(render(<BacktestView result={null} />, {})).toBe('');
  });
});

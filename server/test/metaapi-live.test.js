import { describe, it, expect, vi } from 'vitest';
import {
  createLiveMetaApi,
  mapSdkError,
  toCopyFactorySubscription,
  dealsToTrades,
} from '../src/integrations/metaapi/live.js';
import { MetaApiError, USER_MESSAGES, userFacing } from '../src/integrations/metaapi/errors.js';

const err = (name, message = '', extra = {}) =>
  Object.assign(new Error(message), { name, ...extra });

describe('error mapping', () => {
  it.each([
    [
      err('TooManyRequestsError', 'slow down', {
        metadata: { recommendedRetryTime: new Date(Date.now() + 3000).toISOString() },
      }),
      'rate_limited',
      true,
    ],
    [err('ConflictError', 'exists', { status: 409 }), 'account_exists', false],
    [err('NotFoundError', 'nope', { status: 404 }), 'not_found', false],
    [err('Error', 'E_AUTH: authorization failed'), 'invalid_credentials', false],
    [err('Error', 'E_SRV_NOT_FOUND'), 'server_not_found', false],
    [err('Error', 'broker is not supported'), 'broker_unsupported', false],
    [err('TimeoutError', 'timed out'), 'timeout', false],
    [err('InternalError', 'oops', { status: 500 }), 'unavailable', true],
    [err('Error', 'socket hang up'), 'unavailable', true],
    [err('Error', 'something odd'), 'unknown', false],
  ])('%s -> %s', (e, code, retriable) => {
    const mapped = mapSdkError(e);
    expect(mapped).toBeInstanceOf(MetaApiError);
    expect(mapped.code).toBe(code);
    expect(!!mapped.retriable).toBe(retriable);
  });

  it('honours the recommended retry time', () => {
    expect(
      mapSdkError(
        err('TooManyRequestsError', '', {
          metadata: { recommendedRetryTime: new Date(Date.now() + 3000) },
        }),
      ).retryAfterMs,
    ).toBeGreaterThan(1500);
  });

  it('every user-facing code has a message and a fix', () => {
    for (const [code, v] of Object.entries(USER_MESSAGES)) {
      expect(v.message.length, code).toBeGreaterThan(10);
      expect(v.fix.length, code).toBeGreaterThan(10);
    }
    expect(userFacing('definitely-not-a-code')).toBe(USER_MESSAGES.unknown);
  });
});

describe('toCopyFactorySubscription', () => {
  it('maps risk settings to CopyFactory fields', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    expect(
      toCopyFactorySubscription('S1', {
        multiplier: 0.5,
        maxRiskPerTradePct: 2,
        symbolFilter: ['XAUUSD'],
        maxDrawdownPct: 20,
        startTime: start,
      }),
    ).toEqual({
      strategyId: 'S1',
      multiplier: 0.5,
      maxTradeRisk: 0.02,
      symbolFilter: { included: ['XAUUSD'], excluded: [] },
      riskLimits: [
        {
          type: 'lifetime',
          applyTo: 'equity-difference',
          maxRelativeRisk: 0.2,
          closePositions: false,
          startTime: start,
        },
      ],
    });
  });
  it('omits optional blocks that were not set', () => {
    expect(toCopyFactorySubscription('S1', {})).toEqual({ strategyId: 'S1', multiplier: 1 });
  });
});

describe('dealsToTrades', () => {
  const deal = (o) => ({
    type: 'DEAL_TYPE_BUY',
    slavePositionId: 'P1',
    symbol: 'EURUSD',
    time: '2026-03-01T10:00:00Z',
    strategy: { id: 'S1' },
    quantity: 0.1,
    profit: 0,
    swap: 0,
    ...o,
  });

  it('groups opening and closing deals into one closed trade', () => {
    const [t] = dealsToTrades([
      deal({ profit: 0 }),
      deal({
        type: 'DEAL_TYPE_SELL',
        time: '2026-03-01T12:00:00Z',
        profit: 25.5,
        commission: -0.7,
        swap: -0.1,
      }),
    ]);
    expect(t).toMatchObject({
      externalId: 'P1',
      strategyId: 'S1',
      side: 'buy',
      volume: 0.1,
      profit: 25.5,
    });
    expect(t.closeTime).toEqual(new Date('2026-03-01T12:00:00Z'));
    expect(t.commission).toBeCloseTo(-0.7);
  });
  it('reports a single deal as an open trade', () => {
    expect(dealsToTrades([deal({})])[0].closeTime).toBeNull();
  });
  it('ignores balance and credit deals', () => {
    expect(
      dealsToTrades([deal({ type: 'DEAL_TYPE_BALANCE' }), deal({ slavePositionId: undefined })]),
    ).toEqual([]);
  });
});

/** A fake of the parts of the real SDK we call, recording what the adapter does. */
function fakeSdk({ existingSubscriptions = [] } = {}) {
  const calls = [];
  const account = {
    id: 'acc-1',
    state: 'CREATED',
    name: 'n',
    server: 's',
    magic: 0,
    deploy: vi.fn(async () => calls.push(['deploy'])),
    undeploy: vi.fn(),
    remove: vi.fn(async () => calls.push(['remove'])),
  };
  const sdk = {
    default: class {
      constructor() {
        this.metatraderAccountApi = {
          createAccount: vi.fn(async (a) => {
            calls.push(['createAccount', a]);
            return account;
          }),
          getAccount: vi.fn(async () => account),
        };
      }
    },
    CopyFactory: class {
      constructor() {
        this.configurationApi = {
          getSubscriber: vi.fn(async () => {
            if (existingSubscriptions === null) throw err('NotFoundError', '', { status: 404 });
            return { subscriptions: existingSubscriptions };
          }),
          updateSubscriber: vi.fn(async (id, body) => calls.push(['updateSubscriber', id, body])),
          removeSubscription: vi.fn(async (...a) => calls.push(['removeSubscription', ...a])),
          generateStrategyId: vi.fn(async () => ({ id: 'strat-1' })),
          updateStrategy: vi.fn(async (...a) => calls.push(['updateStrategy', ...a])),
        };
        this.historyApi = {
          getSubscriptionTransactions: vi.fn(async (...a) => {
            calls.push(['txns', ...a]);
            return a[4] === 0
              ? Array.from({ length: 1000 }, (_, i) => ({
                  type: 'DEAL_TYPE_BUY',
                  slavePositionId: `p${i}`,
                  time: new Date(),
                  strategy: { id: 'S' },
                }))
              : [
                  {
                    type: 'DEAL_TYPE_BUY',
                    slavePositionId: 'last',
                    time: new Date(),
                    strategy: { id: 'S' },
                  },
                ];
          }),
        };
        this.tradingApi = {
          getStopouts: vi.fn(async () => [
            {
              strategy: { id: 'S1' },
              reason: 'lifetime-equity-difference',
              reasonDescription: 'limit',
              stoppedAt: new Date(),
              stoppedTill: new Date(),
            },
          ]),
        };
      }
    },
  };
  return { sdk, calls };
}

describe('live adapter call shapes (against a fake SDK)', () => {
  it('creates a SUBSCRIBER account, passing the password through and deploying it', async () => {
    const { sdk, calls } = fakeSdk();
    const live = createLiveMetaApi({ token: 't', region: 'london', reliability: 'high', sdk });
    const { metaApiAccountId } = await live.provisionSubscriberAccount({
      name: 'n',
      platform: 'mt5',
      server: 'S',
      login: 123456,
      password: 'pw',
    });
    expect(metaApiAccountId).toBe('acc-1');
    const [, dto] = calls.find((c) => c[0] === 'createAccount');
    expect(dto).toMatchObject({
      copyFactoryRoles: ['SUBSCRIBER'],
      login: '123456',
      password: 'pw',
      platform: 'mt5',
      region: 'london',
      reliability: 'high',
    });
    expect(calls.some((c) => c[0] === 'deploy')).toBe(true);
  });

  it('provisions masters with the PROVIDER role', async () => {
    const { sdk, calls } = fakeSdk();
    await createLiveMetaApi({ token: 't', sdk }).provisionMaster({
      name: 'm',
      platform: 'mt4',
      server: 'S',
      login: '1',
      password: 'p',
    });
    expect(calls.find((c) => c[0] === 'createAccount')[1].copyFactoryRoles).toEqual(['PROVIDER']);
  });

  it("subscribe keeps the account's other subscriptions and replaces the same strategy", async () => {
    const { sdk, calls } = fakeSdk({
      existingSubscriptions: [
        { strategyId: 'OTHER', multiplier: 2 },
        { strategyId: 'S1', multiplier: 9 },
      ],
    });
    await createLiveMetaApi({ token: 't', sdk }).subscribe({
      subscriberAccountId: 'sub-1',
      strategyId: 'S1',
      settings: { multiplier: 1 },
    });
    const [, id, body] = calls.find((c) => c[0] === 'updateSubscriber');
    expect(id).toBe('sub-1');
    expect(body.subscriptions).toEqual([
      { strategyId: 'OTHER', multiplier: 2 },
      { strategyId: 'S1', multiplier: 1 },
    ]);
  });

  it('subscribe works for a brand-new subscriber (not found yet)', async () => {
    const { sdk, calls } = fakeSdk({ existingSubscriptions: null });
    await createLiveMetaApi({ token: 't', sdk }).subscribe({
      subscriberAccountId: 'new',
      strategyId: 'S1',
      settings: {},
    });
    expect(calls.find((c) => c[0] === 'updateSubscriber')[2].subscriptions).toEqual([
      { strategyId: 'S1', multiplier: 1 },
    ]);
  });

  it('concurrent subscribes for one account do not lose updates', async () => {
    let stored = [];
    const { sdk } = fakeSdk();
    const live = createLiveMetaApi({ token: 't', sdk });
    const cfg = new sdk.CopyFactory().configurationApi;
    const copy = {
      ...cfg,
      getSubscriber: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return { subscriptions: [...stored] };
      },
      updateSubscriber: async (_i, b) => {
        stored = b.subscriptions;
      },
    };
    sdk.CopyFactory = class {
      constructor() {
        this.configurationApi = copy;
      }
    };
    const adapter = createLiveMetaApi({ token: 't', sdk });
    await Promise.all([
      adapter.subscribe({ subscriberAccountId: 'a', strategyId: 'A', settings: {} }),
      adapter.subscribe({ subscriberAccountId: 'a', strategyId: 'B', settings: {} }),
    ]);
    expect(stored.map((s) => s.strategyId).sort()).toEqual(['A', 'B']);
    expect(live.kind).toBe('live');
  });

  it('unsubscribe preserves open positions unless told to close them (the SDK default would close them)', async () => {
    const { sdk, calls } = fakeSdk();
    const live = createLiveMetaApi({ token: 't', sdk });
    await live.unsubscribe({ subscriberAccountId: 'a', strategyId: 'S1' });
    await live.unsubscribe({ subscriberAccountId: 'a', strategyId: 'S1', closePositions: true });
    const modes = calls.filter((c) => c[0] === 'removeSubscription').map((c) => c[3].mode);
    expect(modes).toEqual(['preserve', 'close-immediately']);
  });

  it('pages through history 1000 deals at a time', async () => {
    const { sdk } = fakeSdk();
    const trades = await createLiveMetaApi({ token: 't', sdk }).getSubscriberTrades({
      subscriberAccountId: 'a',
      from: new Date(0),
      till: new Date(),
      strategyIds: ['S'],
    });
    expect(trades).toHaveLength(1001);
  });

  it('maps SDK errors from any call to normalised errors', async () => {
    const { sdk } = fakeSdk();
    sdk.default = class {
      constructor() {
        this.metatraderAccountApi = {
          createAccount: async () => {
            throw err('ConflictError', 'dup', { status: 409 });
          },
        };
      }
    };
    await expect(
      createLiveMetaApi({ token: 't', sdk }).provisionSubscriberAccount({
        name: 'n',
        platform: 'mt5',
        server: 's',
        login: '1',
        password: 'p',
      }),
    ).rejects.toMatchObject({ code: 'account_exists' });
  });

  it('normalises stop-outs', async () => {
    const { sdk } = fakeSdk();
    const [s] = await createLiveMetaApi({ token: 't', sdk }).getStopouts('a');
    expect(s).toMatchObject({
      strategyId: 'S1',
      reason: 'lifetime-equity-difference',
      description: 'limit',
    });
  });
});

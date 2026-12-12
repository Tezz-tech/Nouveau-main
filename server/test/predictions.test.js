import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import {
  usePredictionsEnv,
  botClient,
  goldBuy,
  candles,
  nextMinute,
  MIN,
} from './helpers/phase7.js';
import { CURRENT_DISCLOSURES } from '@nouveau/shared/experience';
import { Prediction } from '../src/models/Prediction.js';
import { User } from '../src/models/User.js';
import { Notification } from '../src/models/Notification.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { evaluatePredictions } from '../src/services/predictions.js';
import { updateSettings } from '../src/services/settings.js';

useTestDb();
useTradingEnv();
const env = usePredictionsEnv();

const accepted = [
  { doc: 'risk', version: CURRENT_DISCLOSURES.risk, at: new Date() },
  { doc: 'predictions', version: CURRENT_DISCLOSURES.predictions, at: new Date() },
];
const proUser = (over = {}) =>
  sessionFor({ experienceMode: 'pro', acceptances: accepted, ...over });
const paidPro = () =>
  proUser({ predictions: { planExpiresAt: new Date(Date.now() + 10 * 86_400_000) } });
const get = (s, p) => request(app).get(`/api/predictions${p}`).set(bearer(s.token));

async function world() {
  const { strategy } = await createWorld();
  const admin = await adminSession();
  const bot = await botClient(admin, { strategyId: String(strategy._id) });
  return { strategy, admin, bot };
}

describe('publishing', () => {
  it('stores a valid prediction as pending, graded by the platform', async () => {
    const { bot } = await world();
    const res = await bot.post('/predictions', goldBuy());
    expect(res.status).toBe(201);
    const p = await Prediction.findById(res.body.id);
    expect(p).toMatchObject({
      status: 'pending',
      resolved: false,
      evaluationSource: 'platform',
      symbol: 'XAUUSD',
    });
  });

  it.each([
    ['stop loss on the wrong side', { stopLoss: 2005 }],
    ['take profits on the wrong side', { takeProfits: [1990] }],
    ['a symbol that is not allowed', { symbol: 'DOGEUSD' }],
    ['a timeframe that is not allowed', { timeframe: 'M1' }],
    ['a window that is too short', { validUntil: new Date(Date.now() + 60_000).toISOString() }],
    ['a confidence above 100', { confidence: 120 }],
    ['an invented field', { status: 'tp1_hit' }],
  ])('refuses %s', async (_name, over) => {
    const { bot } = await world();
    const res = await bot.post('/predictions', goldBuy(over));
    expect(res.status).toBe(422);
    expect(await Prediction.countDocuments()).toBe(0);
  });

  it('refuses a symbol outside the bot’s own list', async () => {
    const { strategy, admin } = await world();
    const fx = await botClient(admin, { name: 'FX bot', symbols: ['EURUSD'] });
    expect((await fx.post('/predictions', goldBuy())).status).toBe(422);
    void strategy;
  });

  it('refuses everything from a halted bot', async () => {
    const { bot, admin } = await world();
    await request(app)
      .post(`/api/admin/bots/${bot.botId}/enabled`)
      .set(bearer(admin.token))
      .send({ enabled: false });
    const res = await bot.post('/predictions', goldBuy());
    expect(res.status).toBe(423);
  });

  it('cannot be edited once published', async () => {
    const { bot } = await world();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    await Prediction.updateOne(
      { _id: id },
      { stopLoss: 1, confidence: 1, rationale: 'rewritten after the fact' },
    );
    const p = await Prediction.findById(id);
    expect(p.stopLoss).toBe(1990);
    expect(p.confidence).toBe(72);
    expect(p.rationale).toMatch(/Pullback/);
    p.symbol = 'EURUSD';
    await p.save();
    expect((await Prediction.findById(id)).symbol).toBe('XAUUSD');
  });

  it('can be withdrawn only while pending, with a reason', async () => {
    const { bot } = await world();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    expect((await bot.post(`/predictions/${id}/invalidate`, { reason: 'no' })).status).toBe(422);
    const ok = await bot.post(`/predictions/${id}/invalidate`, {
      reason: 'News makes the setup void',
    });
    expect(ok.body.status).toBe('invalidated');
    expect(
      (await bot.post(`/predictions/${id}/invalidate`, { reason: 'Again, for good measure' }))
        .status,
    ).toBe(409);

    const second = (await bot.post('/predictions', goldBuy())).body.id;
    await Prediction.updateOne({ _id: second }, { status: 'triggered' });
    const late = await bot.post(`/predictions/${second}/invalidate`, { reason: 'Hiding a loser' });
    expect(late.status).toBe(409);
    expect((await Prediction.findById(second)).status).toBe('triggered');
  });

  it('a bot cannot touch another bot’s prediction', async () => {
    const { bot, admin } = await world();
    const other = await botClient(admin, { name: 'Other' });
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    expect(
      (await other.post(`/predictions/${id}/invalidate`, { reason: 'Not mine to cancel' })).status,
    ).toBe(404);
  });
});

describe('who can see predictions', () => {
  it('Autopilot users get a plain 404: the feature is not even hinted at', async () => {
    const s = await sessionFor({ experienceMode: 'autopilot', acceptances: accepted });
    for (const p of ['', '/status', '/track-record', '/watchlist'])
      expect((await get(s, p)).status).toBe(404);
  });

  it('needs the versioned disclaimer before showing anything', async () => {
    const s = await sessionFor({ experienceMode: 'pro', acceptances: [accepted[0]] });
    const res = await get(s, '');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('disclaimer_required');
    expect((await get(s, '/status')).status).toBe(200); // the gate screen can still load
    const wrong = await request(app)
      .post('/api/predictions/disclaimer')
      .set(bearer(s.token))
      .send({ doc: 'risk', version: CURRENT_DISCLOSURES.risk });
    expect(wrong.status).toBe(422);
    const ok = await request(app)
      .post('/api/predictions/disclaimer')
      .set(bearer(s.token))
      .send({ doc: 'predictions', version: CURRENT_DISCLOSURES.predictions });
    expect(ok.status).toBe(200);
    expect((await get(s, '')).status).toBe(200);
  });

  it('can be switched off for everyone, or for a country', async () => {
    const s = await paidPro();
    const admin = await adminSession();
    await updateSettings(admin.id, { predictionsBlockedCountries: ['NG'] }, null);
    expect((await get(s, '')).status).toBe(404);
    await updateSettings(
      admin.id,
      { predictionsBlockedCountries: [], predictionsEnabled: false },
      null,
    );
    expect((await get(s, '')).status).toBe(404);
    expect((await request(app).get('/api/public/track-record')).status).toBe(404);
  });

  it('paying users see everything at once', async () => {
    const { bot } = await world();
    const s = await paidPro();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    const list = await get(s, '');
    expect(list.body.access).toBe('full');
    expect(list.body.items[0]).toMatchObject({
      id,
      locked: false,
      stopLoss: 1990,
      entryZone: { from: 2000, to: 2002 },
    });
    expect(list.body.items[0].rationale).toMatch(/Pullback/);
    expect((await get(s, `/${id}`)).body.prediction.takeProfits).toEqual([2012, 2023, 2034]);
  });

  it('others see a delayed preview with the levels hidden until it resolves', async () => {
    const { bot } = await world();
    const s = await proUser();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    // Too new: not shown at all.
    expect((await get(s, '')).body.items).toHaveLength(0);
    expect((await get(s, `/${id}`)).status).toBe(404);
    // Past the delay: shown, but locked.
    await Prediction.collection.updateOne(
      { _id: (await Prediction.findById(id))._id },
      { $set: { publishedAt: new Date(Date.now() - 2 * 3_600_000) } },
    );
    const list = await get(s, '');
    expect(list.body.access).toBe('preview');
    const item = list.body.items[0];
    expect(item).toMatchObject({
      id,
      locked: true,
      symbol: 'XAUUSD',
      direction: 'buy',
      confidence: 72,
    });
    for (const k of ['entryZone', 'stopLoss', 'takeProfits', 'rationale', 'chartAnnotations'])
      expect(item).not.toHaveProperty(k);
    expect(JSON.stringify(list.body)).not.toContain('1990');
    expect((await get(s, `/${id}/chart`)).body).toMatchObject({ locked: true, candles: [] });
    // Once resolved, everything is open.
    await Prediction.collection.updateOne(
      { _id: (await Prediction.findById(id))._id },
      {
        $set: {
          resolved: true,
          status: 'sl_hit',
          outcome: { resultR: -1, resultPips: -110, hitLevel: 'sl', resolvedAt: new Date() },
        },
      },
    );
    const open = (await get(s, '')).body.items[0];
    expect(open).toMatchObject({ locked: false, stopLoss: 1990 });
  });

  it('calls at 50% confidence or below are free and live; stronger ones are for paying members', async () => {
    const { bot } = await world();
    const s = await proUser();
    const weak = (await bot.post('/predictions', goldBuy({ confidence: 50 }))).body.id;
    const strong = (
      await bot.post(
        '/predictions',
        goldBuy({
          symbol: 'EURUSD',
          entryZone: { from: 1.085, to: 1.0855 },
          stopLoss: 1.08,
          takeProfits: [1.09, 1.095, 1.1],
          confidence: 51,
        }),
      )
    ).body.id;
    const list = await get(s, '');
    expect(list.body.access).toBe('preview');
    // The free call is there at once, in full. The stronger one is not shown yet (preview delay).
    expect(list.body.items.map((i) => i.id)).toEqual([weak]);
    expect(list.body.items[0]).toMatchObject({ free: true, locked: false, stopLoss: 1990 });
    expect((await get(s, `/${weak}`)).body.prediction.takeProfits).toEqual([2012, 2023, 2034]);
    expect((await get(s, `/${strong}`)).status).toBe(404);
    // After the delay the stronger call shows, locked.
    await Prediction.collection.updateOne(
      { _id: (await Prediction.findById(strong))._id },
      { $set: { publishedAt: new Date(Date.now() - 2 * 3_600_000) } },
    );
    const later = (await get(s, '')).body.items.find((i) => i.id === strong);
    expect(later).toMatchObject({ free: false, locked: true, confidence: 51 });
    expect(later).not.toHaveProperty('stopLoss');
  });

  it('a plan bought through a subscription setting unlocks it too', async () => {
    const { bot, strategy } = await world();
    const admin = await adminSession();
    const s = await proUser();
    await bot.post('/predictions', goldBuy());
    expect((await get(s, '')).body.access).toBe('preview');
    await activeSubscription(null, s, strategy);
    expect((await get(s, '')).body.access).toBe('preview');
    await updateSettings(admin.id, { predictionsIncludedWithSubscription: true }, null);
    expect((await get(s, '')).body.access).toBe('full');
  });

  it('filters by symbol, bot, confidence and status', async () => {
    const { bot } = await world();
    const s = await paidPro();
    await bot.post('/predictions', goldBuy({ confidence: 40 }));
    await bot.post(
      '/predictions',
      goldBuy({
        symbol: 'EURUSD',
        entryZone: { from: 1.08, to: 1.081 },
        stopLoss: 1.07,
        takeProfits: [1.09],
        confidence: 90,
      }),
    );
    expect((await get(s, '?symbol=EURUSD')).body.items).toHaveLength(1);
    expect((await get(s, '?minConfidence=80')).body.items).toHaveLength(1);
    expect((await get(s, '?status=pending')).body.items).toHaveLength(2);
    expect((await get(s, '?status=sl_hit')).body.items).toHaveLength(0);
    expect((await get(s, '?timeframe=D1')).body.items).toHaveLength(0);
    expect((await get(s, '?symbol=%3Cscript%3E')).body.items).toHaveLength(0);
  });
});

describe('grading by the platform', () => {
  it('moves a prediction through its states from the price feed', async () => {
    const { bot } = await world();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    const t = nextMinute();
    env.prices.setCandles(
      'XAUUSD',
      candles(t, [
        [2010, 2015],
        [2001, 2004],
        [2005, 2013],
      ]),
    );
    const sum = await evaluatePredictions(new Date(t + 5 * MIN));
    expect(sum).toMatchObject({ checked: 1, changed: 1 });
    expect(await Prediction.findById(id)).toMatchObject({
      status: 'tp1_hit',
      resolved: false,
      reached: 1,
    });
    env.prices.setCandles('XAUUSD', [
      ...candles(t, [
        [2010, 2015],
        [2001, 2004],
        [2005, 2013],
      ]),
      ...candles(t + 3 * MIN, [[2020, 2040]]),
    ]);
    await evaluatePredictions(new Date(t + 6 * MIN));
    const done = await Prediction.findById(id);
    expect(done).toMatchObject({ status: 'tp3_hit', resolved: true });
    expect(done.outcome).toMatchObject({ hitLevel: 'tp3', resultR: 3 });
  });

  it('grades a stop loss, and counts a same-candle stop and target as a stop', async () => {
    const { bot } = await world();
    const a = (await bot.post('/predictions', goldBuy())).body.id;
    const b = (await bot.post('/predictions', goldBuy())).body.id;
    const t = nextMinute();
    env.prices.setCandles(
      'XAUUSD',
      candles(t, [
        [2001, 2004],
        [1985, 2030],
      ]),
    );
    await evaluatePredictions(new Date(t + 5 * MIN));
    for (const id of [a, b]) {
      const p = await Prediction.findById(id);
      expect(p).toMatchObject({ status: 'sl_hit', resolved: true });
      expect(p.outcome.resultR).toBe(-1);
    }
  });

  it('is idempotent: grading twice changes nothing and double counts nothing', async () => {
    const { bot } = await world();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    const t = nextMinute();
    env.prices.setCandles(
      'XAUUSD',
      candles(t, [
        [2001, 2004],
        [2005, 2013],
      ]),
    );
    await evaluatePredictions(new Date(t + 5 * MIN));
    const first = await Prediction.findById(id);
    const again = await evaluatePredictions(new Date(t + 5 * MIN));
    expect(again.changed).toBe(0);
    expect((await Prediction.findById(id)).status).toBe(first.status);
  });

  it('expires a prediction that never triggered, and marks the result as zero', async () => {
    const { bot } = await world();
    const { id } = (
      await bot.post(
        '/predictions',
        goldBuy({ validUntil: new Date(Date.now() + 10 * MIN).toISOString() }),
      )
    ).body;
    const t = nextMinute();
    env.prices.setCandles('XAUUSD', candles(t, [[2050, 2060]]));
    await evaluatePredictions(new Date(Date.now() + 20 * MIN));
    const p = await Prediction.findById(id);
    expect(p).toMatchObject({ status: 'expired', resolved: true });
    expect(p.outcome.resultR).toBe(0);
  });

  it('survives a price feed outage and tries again', async () => {
    const { bot } = await world();
    await bot.post('/predictions', goldBuy());
    const real = env.prices.candles;
    env.prices.candles = async () => {
      throw new Error('feed down');
    };
    const out = await evaluatePredictions(new Date(Date.now() + 5 * MIN));
    expect(out.errors).toBe(1);
    env.prices.candles = real;
    expect((await evaluatePredictions(new Date(Date.now() + 5 * MIN))).errors).toBe(0);
  });

  it('pushes live updates only to people entitled to see them in full', async () => {
    const { bot } = await world();
    const full = await paidPro();
    const preview = await proUser();
    await bot.post('/predictions', goldBuy());
    const { setRealtimeSink } = await import('../src/realtime/index.js');
    const seen = [];
    setRealtimeSink((e) => seen.push(e));
    await bot.post('/predictions', goldBuy({ confidence: 60 }));
    setRealtimeSink(null);
    const to = (s) => seen.filter((e) => e.room === s.id && e.event === 'prediction:new');
    expect(to(full)).toHaveLength(1);
    expect(to(full)[0].payload.stopLoss).toBe(1990);
    expect(to(preview)).toHaveLength(0);
  });
});

describe('the track record', () => {
  async function seed() {
    const { bot } = await world();
    const ids = [];
    for (const [status, r] of [
      ['tp2_hit', 2],
      ['sl_hit', -1],
      ['sl_hit', -1],
      ['expired', 0],
    ]) {
      const id = (await bot.post('/predictions', goldBuy())).body.id;
      await Prediction.updateOne(
        { _id: id },
        {
          status,
          resolved: true,
          outcome: { resultR: r, resolvedAt: new Date(), hitLevel: status },
        },
      );
      ids.push(id);
    }
    const open = (await bot.post('/predictions', goldBuy())).body.id;
    const withdrawn = (await bot.post('/predictions', goldBuy())).body.id;
    await bot.post(`/predictions/${withdrawn}/invalidate`, { reason: 'Setup no longer valid' });
    return { bot, ids, open };
  }

  it('includes every loss, expiry and withdrawal, and the public sees resolved ones only', async () => {
    const { open } = await seed();
    const pub = await request(app).get('/api/public/track-record');
    expect(pub.status).toBe(200);
    expect(pub.body.allTime).toMatchObject({
      wins: 1,
      losses: 2,
      expired: 1,
      invalidated: 1,
      graded: 3,
    });
    expect(pub.body.allTime.winRatePct).toBe(33.3);
    expect(pub.body.recent.map((p) => p.id)).not.toContain(open);
    expect(pub.body.recent.some((p) => p.status === 'sl_hit')).toBe(true);
    expect(pub.body.recent.every((p) => p.resolved)).toBe(true);
  });

  it('shows Pro users the same figures, plus what is still open', async () => {
    await seed();
    const s = await proUser();
    const res = await get(s, '/track-record');
    expect(res.body.allTime).toMatchObject({ wins: 1, losses: 2, open: 1, published: 6 });
    expect((await get(s, '/history')).body.items.every((p) => p.resolved)).toBe(true);
  });
});

describe('watchlist and alerts', () => {
  it('saves symbols and preferences, ignoring symbols that are not offered', async () => {
    const s = await paidPro();
    const put = await request(app)
      .put('/api/predictions/watchlist')
      .set(bearer(s.token))
      .send({
        symbols: ['XAUUSD', 'DOGEUSD'],
        alerts: { newPredictions: true, statusChanges: false, minConfidence: 60, email: true },
      });
    expect(put.status).toBe(200);
    expect(put.body.symbols).toEqual(['XAUUSD']);
    expect(put.body.alerts).toMatchObject({ statusChanges: false, minConfidence: 60 });
    expect(
      (
        await request(app)
          .put('/api/predictions/watchlist')
          .set(bearer(s.token))
          .send({ symbols: 'x' })
      ).status,
    ).toBe(422);
  });

  it('alerts watchers of a symbol above their confidence floor, and nobody else', async () => {
    const { bot } = await world();
    const watcher = await paidPro();
    const picky = await paidPro();
    const other = await paidPro();
    const preview = await proUser();
    const watch = (s, body) =>
      request(app).put('/api/predictions/watchlist').set(bearer(s.token)).send(body);
    await watch(watcher, { symbols: ['XAUUSD'] });
    await watch(picky, { symbols: ['XAUUSD'], alerts: { minConfidence: 90 } });
    await watch(other, { symbols: ['EURUSD'] });
    await watch(preview, { symbols: ['XAUUSD'] }).catch(() => {});
    await bot.post('/predictions', goldBuy({ confidence: 72 }));
    const n = (s) => Notification.countDocuments({ user: s.id, type: 'prediction.new' });
    expect(await n(watcher)).toBe(1);
    expect(await n(picky)).toBe(0);
    expect(await n(other)).toBe(0);
    expect(await n(preview)).toBe(0);
    const note = await Notification.findOne({ user: watcher.id, type: 'prediction.new' });
    expect(note.body).toMatch(/Not financial advice/);
  });

  it('alerts on status changes when asked to', async () => {
    const { bot } = await world();
    const s = await paidPro();
    await request(app)
      .put('/api/predictions/watchlist')
      .set(bearer(s.token))
      .send({ symbols: ['XAUUSD'] });
    await bot.post('/predictions', goldBuy());
    const t = nextMinute();
    env.prices.setCandles(
      'XAUUSD',
      candles(t, [
        [2001, 2004],
        [2005, 2013],
      ]),
    );
    await evaluatePredictions(new Date(t + 5 * MIN));
    expect(await Notification.countDocuments({ user: s.id, type: 'prediction.status' })).toBe(1);
  });

  it('serves live prices for the watchlist, only for offered symbols', async () => {
    const s = await paidPro();
    const res = await get(s, '/prices?symbols=XAUUSD,DOGEUSD');
    expect(Object.keys(res.body.prices)).toEqual(['XAUUSD']);
    expect(res.body.prices.XAUUSD.price).toBeGreaterThan(0);
  });
});

describe('charts', () => {
  it('returns candles around the prediction for people who can see the levels', async () => {
    const { bot } = await world();
    const s = await paidPro();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    const res = await get(s, `/${id}/chart`);
    expect(res.body.locked).toBe(false);
    expect(res.body.candles.length).toBeGreaterThan(10);
    expect(res.body.candles.length).toBeLessThanOrEqual(400);
    expect(res.body.candles[0]).toHaveProperty('high');
  });
});

describe('the predictions plan', () => {
  it('is paid like any payment and unlocks live access for 30 days, stacking if renewed early', async () => {
    const s = await sessionFor({ experienceMode: 'pro', acceptances: accepted, country: 'NG' });
    const start = await request(app)
      .post('/api/predictions/plan/checkout')
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    expect(start.status).toBe(201);
    expect(start.body.payment).toMatchObject({
      purpose: 'predictions',
      currency: 'NGN',
      usdCents: 1900,
      amount: 1900 * 1600,
    });
    expect((await get(s, '')).body.access).toBe('preview');
    await request(app)
      .post(`/api/billing/mock/${start.body.payment.id}/complete`)
      .set(bearer(s.token))
      .send({ outcome: 'success' });
    const u = await User.findById(s.id);
    const days = (u.predictions.planExpiresAt - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect((await get(s, '')).body.access).toBe('full');
    expect(
      await AuditLog.countDocuments({ action: 'predictions.plan_paid', 'target.id': s.id }),
    ).toBe(1);

    const again = await request(app)
      .post('/api/predictions/plan/checkout')
      .set(bearer(s.token))
      .send({ provider: 'nowpayments', payCurrency: 'usdttrc20' });
    await request(app)
      .post(`/api/billing/mock/${again.body.payment.id}/complete`)
      .set(bearer(s.token))
      .send({ outcome: 'finished' });
    const stacked = (await User.findById(s.id)).predictions.planExpiresAt;
    expect((stacked - Date.now()) / 86_400_000).toBeGreaterThan(59.9);
  });

  it('Autopilot users cannot buy it', async () => {
    const s = await sessionFor({ experienceMode: 'autopilot' });
    const res = await request(app)
      .post('/api/predictions/plan/checkout')
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    expect(res.status).toBe(404);
  });
});

describe('manual override', () => {
  it('is super admin only, needs a reason, keeps the platform grade, and is audited and visible', async () => {
    const { bot } = await world();
    const admin = await adminSession();
    const { id } = (await bot.post('/predictions', goldBuy())).body;
    const url = `/api/admin/predictions/${id}/override`;
    expect(
      (
        await request(app)
          .post(url)
          .set(bearer(admin.token))
          .send({ status: 'sl_hit', reason: 'short' })
      ).status,
    ).toBe(422);
    const plain = await sessionFor();
    expect(
      (
        await request(app)
          .post(url)
          .set(bearer(plain.token))
          .send({ status: 'sl_hit', reason: 'Feed glitch on the broker' })
      ).status,
    ).toBe(403);
    const ok = await request(app)
      .post(url)
      .set(bearer(admin.token))
      .send({ status: 'sl_hit', reason: 'Broker feed spiked, graded by hand' });
    expect(ok.status).toBe(200);
    const p = await Prediction.findById(id);
    expect(p).toMatchObject({ status: 'sl_hit', resolved: true });
    expect(p.override.from).toBe('pending');
    const s = await paidPro();
    expect((await get(s, `/${id}`)).body.prediction.overridden).toMatchObject({ was: 'pending' });
    const log = await AuditLog.findOne({ action: 'prediction.overridden', 'target.id': id });
    expect(log.meta.reason).toMatch(/Broker feed/);
  });

  it('shows accuracy per bot to admins', async () => {
    const { bot } = await world();
    const admin = await adminSession();
    const id = (await bot.post('/predictions', goldBuy())).body.id;
    await Prediction.updateOne(
      { _id: id },
      { status: 'tp1_hit', resolved: true, outcome: { resultR: 1, resolvedAt: new Date() } },
    );
    const res = await request(app).get('/api/admin/predictions/accuracy').set(bearer(admin.token));
    expect(res.body.bots[0]).toMatchObject({ name: 'Gold bot', wins: 1, winRatePct: 100 });
  });
});

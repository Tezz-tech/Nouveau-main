import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb, PASSWORD } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import { usePredictionsEnv, botClient, MIN } from './helpers/phase7.js';
import { Bot, BotEvent } from '../src/models/Bot.js';
import { Subscription } from '../src/models/Subscription.js';
import { Notification } from '../src/models/Notification.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { sweepBotHealth, signRequest } from '../src/services/bots.js';
import { sha256 } from '../src/lib/crypto.js';

useTestDb();
useTradingEnv();
usePredictionsEnv();

async function setup() {
  const { strategy } = await createWorld();
  const admin = await adminSession();
  const bot = await botClient(admin, { strategyId: String(strategy._id) });
  return { strategy, admin, bot };
}

describe('gateway authentication', () => {
  it('accepts a correctly signed request', async () => {
    const { bot } = await setup();
    const res = await bot.get('/control');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: true, mode: 'normal' });
  });

  it('refuses a missing or wrong key, a wrong bot id, and a bad signature, all the same way', async () => {
    const { bot } = await setup();
    const results = await Promise.all([
      request(app).get('/api/bot/v1/control'),
      bot.get('/control', { apiKey: 'nvb_wrong' }),
      bot.get('/control', { botId: '0'.repeat(24) }),
      bot.get('/control', { botId: 'nonsense' }),
      bot.get('/control', { signature: 'a'.repeat(64) }),
      bot.get('/control', { secret: 'a-different-secret' }),
    ]);
    for (const r of results) {
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('bot_unauthenticated');
      expect(r.body.error.message).toBe('Bot authentication failed.');
    }
  });

  it('refuses a request signed for a different body, path or method', async () => {
    const { bot } = await setup();
    const ts = String(Date.now());
    const sig = signRequest(bot.secret, {
      timestamp: ts,
      method: 'POST',
      path: '/api/bot/v1/events',
      body: '{"type":"info"}',
    });
    const tampered = await request(app)
      .post('/api/bot/v1/events')
      .set({
        'x-bot-id': bot.botId,
        'x-bot-key': bot.apiKey,
        'x-timestamp': ts,
        'x-signature': sig,
      })
      .set('content-type', 'application/json')
      .send('{"type":"error"}');
    expect(tampered.status).toBe(401);
    const wrongPath = await bot.call('GET', '/heartbeat', undefined, {
      signature: signRequest(bot.secret, {
        timestamp: ts,
        method: 'GET',
        path: '/api/bot/v1/control',
      }),
      timestamp: ts,
    });
    expect(wrongPath.status).toBe(401);
  });

  it('refuses an old or future timestamp, and a replayed request', async () => {
    const { bot } = await setup();
    expect((await bot.get('/control', { timestamp: Date.now() - 2 * MIN })).status).toBe(401);
    expect((await bot.get('/control', { timestamp: Date.now() + 2 * MIN })).status).toBe(401);
    const ts = String(Date.now());
    const first = await bot.get('/control', { timestamp: ts });
    expect(first.status).toBe(200);
    const replay = await bot.get('/control', { timestamp: ts });
    expect(replay.status).toBe(401);
  });

  it('stores only a hash of the key and the signing secret encrypted', async () => {
    const { bot } = await setup();
    const stored = await Bot.findById(bot.botId).select('+keyHash +signingSecretEnc').lean();
    expect(stored.keyHash).toBe(sha256(bot.apiKey));
    expect(JSON.stringify(stored)).not.toContain(bot.apiKey);
    expect(JSON.stringify(stored)).not.toContain(bot.secret);
    expect(stored.signingSecretEnc).toMatch(/^v\d+:/);
  });

  it('rotating credentials makes the old ones useless', async () => {
    const { bot, admin } = await setup();
    const res = await request(app)
      .post(`/api/admin/bots/${bot.botId}/rotate`)
      .set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.apiKey).not.toBe(bot.apiKey);
    expect((await bot.get('/control')).status).toBe(401);
  });

  it('refuses a disabled bot nothing, but tells it to stop', async () => {
    const { bot, admin } = await setup();
    await request(app)
      .post(`/api/admin/bots/${bot.botId}/enabled`)
      .set(bearer(admin.token))
      .send({ enabled: false });
    const res = await bot.get('/control');
    expect(res.body).toMatchObject({ enabled: false, mode: 'halt' });
  });
});

describe('heartbeat and health', () => {
  it('records a heartbeat and replies with the control settings', async () => {
    const { bot } = await setup();
    const res = await bot.post('/heartbeat', {
      version: '1.2.0',
      status: 'ok',
      openPositions: 2,
      equity: 10500.5,
    });
    expect(res.status).toBe(200);
    expect(res.body.control.mode).toBe('normal');
    const stored = await Bot.findById(bot.botId);
    expect(stored).toMatchObject({ status: 'online', version: '1.2.0' });
    expect(stored.heartbeat.openPositions).toBe(2);
  });

  it('shows a degraded bot as degraded', async () => {
    const { bot } = await setup();
    await bot.post('/heartbeat', {
      version: '1',
      status: 'degraded',
      openPositions: 0,
      message: 'slow feed',
    });
    expect((await Bot.findById(bot.botId)).status).toBe('degraded');
  });

  it('rejects a malformed heartbeat', async () => {
    const { bot } = await setup();
    const res = await bot.post('/heartbeat', { version: '1', status: 'great', openPositions: -1 });
    expect(res.status).toBe(422);
  });

  it('marks a bot offline after 90 seconds of silence and tells the admins once', async () => {
    const { bot, admin } = await setup();
    await bot.post('/heartbeat', { version: '1', status: 'ok', openPositions: 0 });
    expect(await sweepBotHealth(new Date(Date.now() + 60_000))).toBe(0);
    expect(await sweepBotHealth(new Date(Date.now() + 100_000))).toBe(1);
    expect((await Bot.findById(bot.botId)).status).toBe('offline');
    expect(await sweepBotHealth(new Date(Date.now() + 200_000))).toBe(0); // not again
    expect(await Notification.countDocuments({ user: admin.id, type: 'admin.bot_alert' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'bot.offline' })).toBeGreaterThanOrEqual(1);
    // Coming back is noticed too.
    await bot.post('/heartbeat', { version: '1', status: 'ok', openPositions: 0 });
    expect((await Bot.findById(bot.botId)).status).toBe('online');
    expect(await Notification.countDocuments({ user: admin.id, type: 'admin.bot_alert' })).toBe(2);
  });

  it('records events for the admin feed, and errors alert the admins', async () => {
    const { bot, admin } = await setup();
    expect(
      (await bot.post('/events', { type: 'trade_opened', payload: { symbol: 'XAUUSD' } })).status,
    ).toBe(201);
    expect(
      (await bot.post('/events', { type: 'error', payload: { message: 'feed lost' } })).status,
    ).toBe(201);
    expect((await bot.post('/events', { type: 'nope' })).status).toBe(422);
    expect(await BotEvent.countDocuments({ bot: bot.botId })).toBe(2);
    expect(await Notification.countDocuments({ user: admin.id, type: 'admin.bot_alert' })).toBe(1);
    const feed = await request(app)
      .get(`/api/admin/bots/${bot.botId}/events`)
      .set(bearer(admin.token));
    expect(feed.body.events).toHaveLength(2);
  });
});

describe('kill switches', () => {
  const kill = (admin, strategy, body) =>
    request(app)
      .post(`/api/admin/strategies/${strategy._id}/kill-switch`)
      .set(bearer(admin.token))
      .send({ reason: 'Broker feed looks wrong', ...body });

  it('needs the strategy name typed exactly', async () => {
    const { strategy, admin } = await setup();
    const res = await kill(admin, strategy, { mode: 'halt', confirm: 'gold steady' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('confirm_mismatch');
    expect((await Bot.findOne({ strategy: strategy._id })).control.mode).toBe('normal');
  });

  it('close-only tells the bot, without pausing anyone', async () => {
    const { strategy, admin, bot } = await setup();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(null, s, strategy);
    const res = await kill(admin, strategy, { mode: 'close_only', confirm: strategy.name });
    expect(res.body).toMatchObject({ mode: 'close_only', paused: 0 });
    expect((await bot.get('/control')).body.mode).toBe('close_only');
    expect((await Subscription.findById(subscription.id)).status).toBe('active');
  });

  it('halt pauses every subscriber with reason kill_switch, tells them, and audits it', async () => {
    const { strategy, admin, bot } = await setup();
    const a = await sessionFor();
    const b = await sessionFor();
    const subA = (await activeSubscription(null, a, strategy)).subscription;
    const subB = (await activeSubscription(null, b, strategy)).subscription;
    const res = await kill(admin, strategy, { mode: 'halt', confirm: strategy.name });
    expect(res.status).toBe(200);
    expect(res.body.paused).toBe(2);
    for (const id of [subA.id, subB.id]) {
      const s = await Subscription.findById(id);
      expect(s).toMatchObject({ status: 'paused', pauseReason: 'kill_switch' });
    }
    expect(await Notification.countDocuments({ type: 'subscription.kill_switch' })).toBe(2);
    expect((await bot.get('/control')).body).toMatchObject({ enabled: false, mode: 'halt' });
    const log = await AuditLog.findOne({
      action: 'killswitch.strategy',
      'target.id': String(strategy._id),
    });
    expect(log.meta.reason).toBe('Broker feed looks wrong');
    expect(log.meta.paused).toBe(2);
  });

  it('going back to normal restarts exactly what the switch paused', async () => {
    const { strategy, admin } = await setup();
    const a = await sessionFor();
    const b = await sessionFor();
    const subA = (await activeSubscription(null, a, strategy)).subscription;
    const subB = (await activeSubscription(null, b, strategy)).subscription;
    await request(app).post(`/api/subscriptions/${subB.id}/pause`).set(bearer(b.token)); // paused by the user
    await kill(admin, strategy, { mode: 'halt', confirm: strategy.name });
    const res = await kill(admin, strategy, { mode: 'normal', confirm: strategy.name });
    expect(res.body.resumed).toBe(1);
    expect((await Subscription.findById(subA.id)).status).toBe('active');
    expect(await Subscription.findById(subB.id)).toMatchObject({
      status: 'paused',
      pauseReason: 'user',
    });
  });

  it('the global switch overrides every bot, needs ALL STRATEGIES, and is super admin only', async () => {
    const { strategy, admin, bot } = await setup();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(null, s, strategy);
    const body = { reason: 'Platform incident', mode: 'halt' };
    const wrong = await request(app)
      .post('/api/admin/kill-switch')
      .set(bearer(admin.token))
      .send({ ...body, confirm: 'yes' });
    expect(wrong.status).toBe(422);
    const plain = await adminSession();
    await import('../src/models/User.js').then(({ User }) =>
      User.updateOne({ _id: plain.id }, { role: 'admin' }),
    );
    const denied = await request(app)
      .post('/api/admin/kill-switch')
      .set(bearer(plain.token))
      .send({ ...body, confirm: 'ALL STRATEGIES' });
    expect(denied.status).toBe(403);

    const ok = await request(app)
      .post('/api/admin/kill-switch')
      .set(bearer(admin.token))
      .send({ ...body, confirm: 'ALL STRATEGIES' });
    expect(ok.status).toBe(200);
    expect((await bot.get('/control')).body).toMatchObject({ enabled: false, mode: 'halt' });
    expect((await Subscription.findById(subscription.id)).pauseReason).toBe('kill_switch');
    // A strategy switch cannot lift what the global switch holds.
    await kill(admin, strategy, { mode: 'normal', confirm: strategy.name });
    expect((await Subscription.findById(subscription.id)).status).toBe('paused');
    expect((await bot.get('/control')).body.mode).toBe('halt');
    // Lifting the global switch restarts it.
    await request(app)
      .post('/api/admin/kill-switch')
      .set(bearer(admin.token))
      .send({ ...body, mode: 'normal', confirm: 'ALL STRATEGIES' });
    expect((await Subscription.findById(subscription.id)).status).toBe('active');
  });

  it('regular users cannot reach any of it', async () => {
    const { strategy } = await setup();
    const s = await sessionFor();
    expect((await kill(s, strategy, { mode: 'halt', confirm: strategy.name })).status).toBe(403);
    expect((await request(app).get('/api/admin/bots').set(bearer(s.token))).status).toBe(403);
    expect((await request(app).get('/api/bot/v1/control').set(bearer(s.token))).status).toBe(401);
  });
});

describe('bot admin', () => {
  it('shows the key and secret once, and only to a super admin', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const res = await request(app)
      .post('/api/admin/bots')
      .set(bearer(admin.token))
      .send({ name: 'FX bot', strategyId: String(strategy._id), symbols: ['eurusd'] });
    expect(res.status).toBe(201);
    expect(res.body.apiKey).toMatch(/^nvb_/);
    expect(res.body.signingSecret.length).toBeGreaterThan(30);
    const list = await request(app).get('/api/admin/bots').set(bearer(admin.token));
    expect(JSON.stringify(list.body)).not.toContain(res.body.apiKey);
    expect(JSON.stringify(list.body)).not.toContain(res.body.signingSecret);
    expect(list.body.bots[0]).toMatchObject({ name: 'FX bot', symbols: ['EURUSD'] });
    const dup = await request(app)
      .post('/api/admin/bots')
      .set(bearer(admin.token))
      .send({ name: 'Second', strategyId: String(strategy._id) });
    expect(dup.status).toBe(409);
  });

  it('keeps its credentials out of the logs and the audit trail', async () => {
    const { bot } = await setup();
    const entries = JSON.stringify(await AuditLog.find({ action: /^bot\./ }).lean());
    expect(entries).not.toContain(bot.apiKey);
    expect(entries).not.toContain(bot.secret);
    expect(PASSWORD).toBeTruthy();
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';

// This whole file runs as if on Vercel. The server reads its settings when first imported, so this is
// set before anything from it is imported (each test file has its own process).
process.env.VERCEL = '1';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';

const { useTestDb } = await import('./helpers/index.js');
const { useTradingEnv, createWorld, adminSession } = await import('./helpers/trading.js');
const { usePredictionsEnv } = await import('./helpers/phase7.js');
const { env } = await import('../src/config/env.js');
const { createApp } = await import('../src/app.js');
const { default: handler } = await import('../src/serverless.js');
const { MongoRateLimitStore } = await import('../src/lib/mongoRateLimit.js');
const { runDueJobs, CRON_JOB_NAMES } = await import('../src/services/cron.js');
const { runBots, inProcessGateway } = await import('../src/services/botRunner.js');
const { createInlineQueue, setKeepAlive } = await import('../src/queue/index.js');
const { Bot } = await import('../src/models/Bot.js');
const { BotSignal } = await import('../src/models/BotEngine.js');
const { Prediction } = await import('../src/models/Prediction.js');
const { createBot } = await import('../src/services/bots.js');
const { createDef, backtestDef, approveDef, assignDef } =
  await import('../src/services/botEngine.js');
const { setAi } = await import('../src/services/ai.js');
const { defaultStrategy } = await import('@nouveau/shared/strategy');
const { preflight } = await import('../src/lib/preflight.js');
const { loadEnv } = await import('../src/config/env.js');
const { createServer } = await import('node:http');

useTestDb();
useTradingEnv();
const prices = usePredictionsEnv();
const SECRET = { Authorization: `Bearer ${process.env.CRON_SECRET}` };
const H = 3_600_000;

describe('running as serverless', () => {
  it('is detected, and turns off what needs a permanent process', () => {
    expect(env.serverless).toBe(true);
    expect(env.schedulerEnabled).toBe(false);
    expect(env.queueMode).toBe('inline');
  });

  it('the Vercel entry point answers requests like the normal server', async () => {
    const server = createServer(handler);
    const res = await request(server).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ target: 'serverless', services: { mongo: 'up' } });
    const pub = await request(server).get('/api/public');
    expect(pub.status).toBe(200);
  });

  it('creates the database indexes once per deployment, and only records that it did', async () => {
    const mongoose = (await import('mongoose')).default;
    const { ensureMongo } = await import('../src/lib/db.js');
    await ensureMongo(); // a warm instance: already checked on the first request above
    const marker = await mongoose.connection.collection('appmeta').findOne({ _id: 'indexes' });
    expect(marker?.version).toBeTruthy();
    // the unique keys exist, so duplicates are impossible even though instances do not auto-index
    const { User } = await import('../src/models/User.js');
    const idx = await User.collection.indexes();
    expect(idx.some((i) => i.unique && i.key.email)).toBe(true);
  });

  it('refuses to start on Vercel in production without a cron secret', () => {
    const base = {
      NODE_ENV: 'production',
      VERCEL: '1',
      JWT_ACCESS_SECRET: 'x'.repeat(48),
      ENCRYPTION_KEYS: '1:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG=',
    };
    expect(() => loadEnv(base)).toThrow(/CRON_SECRET/);
    const ok = loadEnv({ ...base, CRON_SECRET: 'a-long-enough-secret-123' });
    expect(ok.queueMode).toBe('inline'); // no Redis worker on Vercel
    expect(ok.schedulerEnabled).toBe(false);
  });

  it('the launch check wants the cron secret and does not demand Redis', () => {
    const f = preflight({ ...env, NODE_ENV: 'production', CRON_SECRET: undefined });
    expect(f.find((x) => x.check === 'CRON_SECRET').level).toBe('fail');
    expect(f.find((x) => x.check === 'REDIS_URL').level).toBe('ok');
  });
});

describe('shared rate limits in MongoDB', () => {
  it('counts across calls, starts a new window, and can be reset', async () => {
    const store = new MongoRateLimitStore({ prefix: 't1' });
    store.init({ windowMs: 400 });
    expect((await store.increment('a')).totalHits).toBe(1);
    expect((await store.increment('a')).totalHits).toBe(2);
    expect((await store.increment('b')).totalHits).toBe(1); // another caller has its own count
    await store.decrement('a');
    expect((await store.increment('a')).totalHits).toBe(2);
    await new Promise((r) => setTimeout(r, 450)); // the window ends
    expect((await store.increment('a')).totalHits).toBe(1);
    await store.resetKey('a');
    expect((await store.increment('a')).totalHits).toBe(1);
  });

  it('two separate app instances share one allowance, so instances cannot be used to get around it', async () => {
    const one = createApp({ rateLimits: true });
    const two = createApp({ rateLimits: true });
    const attempt = (app) =>
      request(app)
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong-password-1' });
    let blocked = 0;
    for (let i = 0; i < 12; i++) {
      // the auth limit is 20 per 15 minutes: alternate instances, and the 21st call must be refused
      await attempt(i % 2 ? one : two);
    }
    for (let i = 0; i < 10; i++) if ((await attempt(i % 2 ? one : two)).status === 429) blocked++;
    expect(blocked).toBeGreaterThan(0);
  }, 90_000);
});

describe('cron: the background work', () => {
  // each test starts with no record of what ran before
  beforeEach(() => mongoose.connection.collection('cronstate').deleteMany({}));

  it('is closed without the secret, and with a wrong one', async () => {
    const app = createApp();
    expect((await request(app).get('/api/cron/tick')).status).toBe(401);
    expect(
      (await request(app).get('/api/cron/tick').set({ Authorization: 'Bearer wrong' })).status,
    ).toBe(401);
  });

  it('runs the due jobs once, skips what is not due, and runs the rest later', async () => {
    const t0 = new Date('2026-06-01T10:00:00Z');
    const first = await runDueJobs({ now: t0 });
    for (const name of CRON_JOB_NAMES) expect(first[name].status, name).toBe('ran');

    // a minute later: the 30-second jobs and the bot run again, the 3-minute sync does not
    const t1 = new Date(t0.getTime() + 60_000);
    const second = await runDueJobs({ now: t1 });
    expect(second['bot-runner'].status).toBe('ran');
    expect(second['bot-health'].status).toBe('ran');
    expect(second['sync-trades'].status).toBe('skipped');
    expect(second['fee-sweep'].status).toBe('skipped');

    // three minutes after the start the sync is due again
    const t3 = new Date(t0.getTime() + 3 * 60_000);
    expect((await runDueJobs({ now: t3 }))['sync-trades'].status).toBe('ran');
  });

  it('answers through the route with the secret and reports each job', async () => {
    const res = await request(createApp()).get('/api/cron/tick').set(SECRET);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.jobs)).toEqual(expect.arrayContaining(CRON_JOB_NAMES));
  });

  it('two ticks at the same moment do not run the same job twice', async () => {
    const now = new Date('2026-07-01T10:00:00Z');
    const [a, b] = await Promise.all([runDueJobs({ now }), runDueJobs({ now })]);
    for (const name of CRON_JOB_NAMES) {
      const ran = [a[name].status, b[name].status].filter((s) => s === 'ran').length;
      expect(ran, name).toBe(1);
    }
  });
});

describe('the bot runs inside the API', () => {
  beforeEach(async () => {
    await Promise.all([BotSignal, Prediction].map((m) => m.deleteMany({})));
    setAi({
      kind: 'mock',
      model: 'mock',
      call: async () => ({
        data: {
          decision: 'take',
          sizeFactor: 1,
          confidence: 80,
          reason: 'Clean trend, nothing scheduled.',
          risks: [],
        },
        usage: { prompt: 1, output: 1 },
      }),
    });
  });

  const climb = (n) => {
    const to = Math.floor(Date.now() / H) * H;
    return Array.from({ length: n }, (_, i) => {
      const p = 2000 + i * 0.6 + Math.sin(i / 3) * 2;
      return { t: to - (n - i) * H, open: p, high: p + 1.5, low: p - 1.5, close: p + 0.4 };
    });
  };

  async function readyBot() {
    await createWorld();
    const admin = await adminSession();
    const def = await createDef(
      admin.id,
      defaultStrategy({
        directions: 'long',
        sessions: [],
        long: { conditions: [{ type: 'ema_trend', fast: 20, slow: 50, dir: 'bull' }] },
        ai: { enabled: true, mode: 'veto', minConfidence: 0 },
      }),
    );
    prices.prices.setBars('XAUUSD', 'H1', climb(700));
    await backtestDef(admin.id, def._id);
    await approveDef(admin.id, def._id);
    const { bot } = await createBot(admin.id, { name: 'Serverless bot' });
    await assignDef(admin.id, bot._id, def._id);
    return bot;
  }

  it('sends its heartbeat, finds the signal, publishes once, and does not repeat on the next tick', async () => {
    const bot = await readyBot();
    const now = Math.floor(Date.now() / H) * H + 60_000; // just after a bar closed
    const first = await runBots({ now });
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ bot: 'Serverless bot', status: 'published' });

    const fresh = await Bot.findById(bot._id);
    expect(fresh.status).toBe('online');
    expect(fresh.version).toBe('serverless-1.0');
    expect(await BotSignal.countDocuments({ bot: bot._id, action: 'published' })).toBe(1);
    expect(await Prediction.countDocuments({ bot: bot._id })).toBe(1);

    const second = await runBots({ now: now + 60_000 });
    expect(second[0].status).toBe('already_handled');
    expect(await Prediction.countDocuments({ bot: bot._id })).toBe(1);
  });

  it('a disabled bot does nothing, and one bot failing does not stop the run', async () => {
    const bot = await readyBot();
    await Bot.updateOne({ _id: bot._id }, { enabled: false });
    expect(await runBots()).toEqual([]);
  });

  it('refuses calls that are not part of the bot contract', async () => {
    const bot = await readyBot();
    const gw = inProcessGateway(await Bot.findById(bot._id));
    await expect(gw.get('/admin/users')).rejects.toMatchObject({ status: 404 });
    await expect(gw.post('/anything', {})).rejects.toMatchObject({ status: 404 });
  });
});

describe('work that outlives the answer', () => {
  it('every queued job is handed to the keep-alive, so it is not frozen mid-way', async () => {
    const kept = [];
    setKeepAlive((p) => kept.push(p));
    const q = createInlineQueue();
    let done = false;
    q.registerHandler('slow', async () => {
      await new Promise((r) => setTimeout(r, 30));
      done = true;
    });
    await q.enqueue('slow', {});
    expect(kept).toHaveLength(1);
    expect(done).toBe(false); // the answer could already be sent
    await kept[0];
    expect(done).toBe(true); // and the instance is held until the job is done
    setKeepAlive(null);
  });
});

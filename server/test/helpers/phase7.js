import request from 'supertest';
import { beforeEach } from 'vitest';
import { app } from './index.js';
import { createBot, signRequest } from '../../src/services/bots.js';
import { createMockPrices } from '../../src/integrations/prices/mock.js';
import { setPrices } from '../../src/integrations/prices/index.js';
import { Bot, BotEvent, BotNonce } from '../../src/models/Bot.js';
import { Prediction, Watchlist } from '../../src/models/Prediction.js';
import { KycSubmission } from '../../src/models/KycSubmission.js';
import { Setting } from '../../src/models/Setting.js';
import { resetMaintenanceCache } from '../../src/middleware/maintenance.js';

export const MIN = 60_000;

/** A fresh mock price feed and clean prediction data for every test. */
export function usePredictionsEnv() {
  const ctx = { prices: null };
  beforeEach(async () => {
    await Promise.all(
      [Bot, BotEvent, BotNonce, Prediction, Watchlist, KycSubmission, Setting].map((m) =>
        m.deleteMany({}),
      ),
    );
    ctx.prices = createMockPrices();
    setPrices(ctx.prices);
    resetMaintenanceCache();
  });
  return ctx;
}

/** Create a bot and return a client that signs requests the way a real bot must. */
export async function botClient(admin, { strategyId, symbols = [], name = 'Gold bot' } = {}) {
  const made = await createBot(admin.id ?? admin._id, { name, strategyId, symbols }, null);
  const creds = { botId: String(made.bot._id), apiKey: made.apiKey, secret: made.signingSecret };
  const call = (method, path, body, over = {}) => {
    const raw = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const timestamp = String(over.timestamp ?? Date.now());
    const full = `/api/bot/v1${path}`;
    const signature =
      over.signature ??
      signRequest(over.secret ?? creds.secret, {
        timestamp,
        method,
        path: full.split('?')[0],
        body: raw,
      });
    const agent = request(app);
    const start = agent[method.toLowerCase()](full);
    const req = start
      .set('x-bot-id', over.botId ?? creds.botId)
      .set('x-bot-key', over.apiKey ?? creds.apiKey)
      .set('x-timestamp', timestamp)
      .set('x-signature', signature);
    return raw ? req.set('content-type', 'application/json').send(raw) : req;
  };
  return {
    ...creds,
    bot: made.bot,
    call,
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b, o) => call('POST', p, b, o),
  };
}

/** A valid gold buy, valid for ten hours. Override any field. */
export const goldBuy = (over = {}) => ({
  symbol: 'XAUUSD',
  timeframe: 'H1',
  direction: 'buy',
  entryZone: { from: 2000, to: 2002 },
  stopLoss: 1990,
  takeProfits: [2012, 2023, 2034],
  confidence: 72,
  rationale: 'Pullback into support with momentum turning up.',
  validUntil: new Date(Date.now() + 10 * 3_600_000).toISOString(),
  ...over,
});

/** Candles one minute apart, starting `startMs`, from [low, high] pairs. */
export const candles = (startMs, specs) =>
  specs.map(([low, high], i) => ({
    t: startMs + i * MIN,
    open: (low + high) / 2,
    high,
    low,
    close: (low + high) / 2,
  }));

/** The next whole minute after now: the first candle that can count for a just-published prediction. */
export const nextMinute = () => Math.ceil(Date.now() / MIN) * MIN + MIN;

import { createHmac, randomBytes } from 'node:crypto';
import { strictestMode } from '@nouveau/shared/predictions';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { encrypt, decrypt, sha256, safeEqual } from '../lib/crypto.js';
import { Bot, BotEvent, BotNonce } from '../models/Bot.js';
import { Strategy } from '../models/Strategy.js';
import { Subscription } from '../models/Subscription.js';
import { User } from '../models/User.js';
import { Setting } from '../models/Setting.js';
import { emitToAdmins } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { pauseSubscription, activateSubscription } from './subscriptions.js';

/** A bot is offline after this long without a heartbeat: three missed 30-second beats. */
export const OFFLINE_AFTER_MS = 90_000;
export const SERVERLESS_OFFLINE_AFTER_MS = 240_000;
/** Requests older (or newer) than this are rejected, and a signature can be used once. */
export const REPLAY_WINDOW_MS = 60_000;

// ---------- credentials ----------

const newCredentials = () => ({
  apiKey: `nvb_${randomBytes(24).toString('base64url')}`,
  signingSecret: randomBytes(32).toString('base64url'),
});

/** What the bot must send: HMAC-SHA256 over timestamp, method, path and the body's hash. */
export function signRequest(signingSecret, { timestamp, method, path, body = '' }) {
  const canonical = [timestamp, method.toUpperCase(), path, sha256(body)].join('\n');
  return createHmac('sha256', signingSecret).update(canonical).digest('hex');
}

export function publicBot(b, extra = {}) {
  return {
    id: String(b._id),
    name: b.name,
    strategy: b.strategy ? String(b.strategy._id ?? b.strategy) : null,
    strategyName: b.strategy?.name,
    enabled: b.enabled,
    mode: b.mode ?? 'paper',
    strategyDef: b.strategyDef ? String(b.strategyDef._id ?? b.strategyDef) : null,
    symbols: b.symbols,
    status: b.status,
    version: b.version,
    lastHeartbeatAt: b.lastHeartbeatAt,
    heartbeat: b.heartbeat,
    keyPrefix: b.keyPrefix,
    control: b.control,
    ...extra,
  };
}

/** Create a bot. The key and signing secret are returned here and never again. */
export async function createBot(actor, { name, strategyId, symbols = [] }, req) {
  if (strategyId) {
    const s = await Strategy.findById(strategyId);
    if (!s) throw new AppError(404, 'not_found', 'Strategy not found.');
    if (await Bot.exists({ strategy: strategyId }))
      throw new AppError(409, 'bot_exists', 'That strategy already has a bot.');
  }
  const { apiKey, signingSecret } = newCredentials();
  const bot = await Bot.create({
    name,
    strategy: strategyId,
    symbols,
    keyHash: sha256(apiKey),
    keyPrefix: apiKey.slice(0, 8),
    signingSecretEnc: encrypt(signingSecret),
  });
  if (strategyId) await Strategy.updateOne({ _id: strategyId }, { botId: bot._id });
  await audit(req, {
    actor,
    action: 'bot.created',
    target: { kind: 'bot', id: bot._id },
    after: { name, strategy: strategyId, symbols },
  });
  return { bot, apiKey, signingSecret };
}

export async function rotateCredentials(actor, id, req) {
  const bot = await Bot.findById(id);
  if (!bot) throw new AppError(404, 'not_found', 'Bot not found.');
  const { apiKey, signingSecret } = newCredentials();
  bot.keyHash = sha256(apiKey);
  bot.keyPrefix = apiKey.slice(0, 8);
  bot.signingSecretEnc = encrypt(signingSecret);
  await bot.save();
  await audit(req, {
    actor,
    action: 'bot.credentials_rotated',
    target: { kind: 'bot', id: bot._id },
  });
  return { bot, apiKey, signingSecret };
}

/**
 * Check a gateway request. Throws 401 for anything wrong without saying which part, so a guessed
 * id learns nothing. Order: the bot exists, the key matches, the time is fresh, the signature is
 * right, and this exact signature has not been seen.
 * @param {{botId?: string, key?: string, timestamp?: string, signature?: string, method: string, path: string, body: Buffer|string}} r
 */
export async function authenticateBot({ botId, key, timestamp, signature, method, path, body }) {
  const fail = () => new AppError(401, 'bot_unauthenticated', 'Bot authentication failed.');
  if (!botId || !key || !timestamp || !signature || !/^[a-f0-9]{24}$/i.test(botId)) throw fail();
  const bot = await Bot.findById(botId).select('+keyHash +signingSecretEnc');
  if (!bot || !safeEqual(sha256(key), bot.keyHash)) throw fail();
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) throw fail();
  const expected = signRequest(decrypt(bot.signingSecretEnc), {
    timestamp,
    method,
    path,
    body: body?.toString?.('utf8') ?? '',
  });
  if (!safeEqual(expected, signature)) throw fail();
  try {
    await BotNonce.create({ sig: signature });
  } catch (err) {
    if (err.code === 11000) throw fail(); // replay
    throw err;
  }
  return Bot.findById(bot._id);
}

// ---------- global and per-bot control ----------

const GLOBAL_KEY = 'globalKill';
export async function getGlobalKill() {
  const row = await Setting.findOne({ key: GLOBAL_KEY });
  return row?.value ?? { mode: 'normal' };
}

/** What a bot is told to do: its own mode and enabled flag, tightened by the global switch. */
export async function effectiveControl(bot) {
  const global = await getGlobalKill();
  const own = bot.enabled ? bot.control?.mode : 'halt';
  return {
    enabled: bot.enabled && global.mode !== 'halt' && own !== 'halt',
    mode: strictestMode(own ?? 'normal', global.mode ?? 'normal'),
    maxRiskPerTradePct: bot.control?.maxRiskPerTradePct ?? 1,
    notes: [bot.control?.notes, global.mode !== 'normal' ? `Global switch: ${global.mode}.` : null]
      .filter(Boolean)
      .join(' '),
  };
}

// ---------- gateway actions ----------

export async function recordHeartbeat(bot, body) {
  const wasOffline = bot.status === 'offline' && Boolean(bot.lastHeartbeatAt);
  bot.status = body.status === 'degraded' ? 'degraded' : 'online';
  bot.version = body.version;
  bot.lastHeartbeatAt = new Date();
  bot.heartbeat = { openPositions: body.openPositions, equity: body.equity, message: body.message };
  bot.offlineAlertedAt = undefined;
  await bot.save();
  if (wasOffline)
    await logEvent(bot, 'system', { message: 'Bot is back online.' }, { notifyAdmins: true });
  emitToAdmins('bot:heartbeat', {
    id: String(bot._id),
    status: bot.status,
    at: bot.lastHeartbeatAt,
  });
  return effectiveControl(bot);
}

export async function logEvent(bot, type, payload, { notifyAdmins = false } = {}) {
  const e = await BotEvent.create({ bot: bot._id, type, payload });
  emitToAdmins('bot:event', { bot: String(bot._id), name: bot.name, type, payload, at: e.at });
  if (notifyAdmins) await alertAdmins(`Bot ${bot.name}: ${payload?.message ?? type}`, bot);
  return e;
}

async function alertAdmins(message, bot) {
  const admins = await User.find({
    role: { $in: ['admin', 'super_admin'] },
    status: 'active',
  }).select('_id');
  await Promise.all(
    admins.map((a) =>
      notify(a._id, {
        type: 'admin.bot_alert',
        title: message,
        data: { botId: String(bot._id) },
        email: true,
      }),
    ),
  );
}

/** Mark bots that stopped sending heartbeats offline, and tell the admins once. */
export async function sweepBotHealth(now = new Date()) {
  const stale = await Bot.find({
    enabled: true,
    status: { $ne: 'offline' },
    // Serverless bots report once a minute (the cron tick), not every 30 seconds.
    lastHeartbeatAt: {
      $lt: new Date(
        now.getTime() - (env.serverless ? SERVERLESS_OFFLINE_AFTER_MS : OFFLINE_AFTER_MS),
      ),
    },
  });
  for (const bot of stale) {
    bot.status = 'offline';
    bot.offlineAlertedAt = now;
    await bot.save();
    await audit(null, { action: 'bot.offline', target: { kind: 'bot', id: bot._id } });
    await logEvent(
      bot,
      'system',
      {
        message: `No heartbeat for ${(env.serverless ? SERVERLESS_OFFLINE_AFTER_MS : OFFLINE_AFTER_MS) / 1000} seconds. The bot is offline.`,
      },
      { notifyAdmins: true },
    );
    logger.warn({ botId: String(bot._id) }, 'Bot offline');
  }
  return stale.length;
}

// ---------- kill switches ----------

/**
 * Set a strategy's control mode. `halt` also pauses every running subscription on the strategy
 * (reason `kill_switch`) and tells the customers. Going back to `normal` restarts exactly the
 * subscriptions this switch paused. The confirmation must be the strategy's name.
 */
export async function setStrategyMode(actor, strategyId, { mode, confirm, reason }, req) {
  const strategy = await Strategy.findById(strategyId);
  if (!strategy) throw new AppError(404, 'not_found', 'Strategy not found.');
  if (confirm !== strategy.name)
    throw new AppError(422, 'confirm_mismatch', 'Type the strategy name exactly to confirm.');
  const bot = await Bot.findOne({ strategy: strategy._id });
  const before = bot?.control?.mode ?? 'normal';
  if (bot) {
    bot.control.mode = mode;
    bot.control.changedAt = new Date();
    bot.control.changedBy = actor;
    bot.control.notes = reason;
    await bot.save();
    emitToAdmins('bot:mode', { id: String(bot._id), mode });
  }
  const affected = await applyHalt([strategy._id], mode, actor, req);
  await audit(req, {
    actor,
    action: 'killswitch.strategy',
    target: { kind: 'strategy', id: strategy._id },
    before: { mode: before },
    after: { mode },
    meta: { reason, ...affected },
  });
  return { mode, ...affected };
}

/** Super admin: one switch for every strategy. The confirmation is "ALL STRATEGIES". */
export async function setGlobalMode(actor, { mode, confirm, reason }, req) {
  if (confirm !== 'ALL STRATEGIES')
    throw new AppError(422, 'confirm_mismatch', 'Type ALL STRATEGIES exactly to confirm.');
  const before = await getGlobalKill();
  await Setting.updateOne(
    { key: GLOBAL_KEY },
    { value: { mode, reason, at: new Date(), by: String(actor) }, updatedBy: actor },
    { upsert: true },
  );
  const ids = (await Strategy.find({ status: { $in: ['live', 'paused'] } }).select('_id')).map(
    (s) => s._id,
  );
  const affected = await applyHalt(ids, mode, actor, req);
  emitToAdmins('bot:mode', { global: true, mode });
  await audit(req, {
    actor,
    action: 'killswitch.global',
    before,
    after: { mode },
    meta: { reason, ...affected },
  });
  return { mode, ...affected };
}

async function applyHalt(strategyIds, mode, actor, req) {
  let paused = 0;
  let resumed = 0;
  if (mode === 'halt') {
    const subs = await Subscription.find({
      strategy: { $in: strategyIds },
      status: { $in: ['active', 'past_due'] },
    });
    for (const sub of subs) {
      try {
        await pauseSubscription(sub._id, 'kill_switch', { actor, req });
        paused++;
        await notify(sub.user, {
          type: 'subscription.kill_switch',
          title: 'Copying paused for safety',
          body: 'Nouveau paused this strategy as a precaution. Your money is untouched in your broker account. We will tell you when it restarts.',
          data: { subscriptionId: String(sub._id) },
          email: true,
        });
      } catch (err) {
        logger.error(
          { err: err.message, subscriptionId: String(sub._id) },
          'Kill switch pause failed',
        );
      }
    }
  } else if (mode === 'normal') {
    // Only restart what a kill switch paused, and only if no switch is still holding it.
    const global = await getGlobalKill();
    const subs = await Subscription.find({
      strategy: { $in: strategyIds },
      status: 'paused',
      pauseReason: 'kill_switch',
    });
    for (const sub of subs) {
      const bot = await Bot.findOne({ strategy: sub.strategy });
      if (global.mode === 'halt' || bot?.control?.mode === 'halt') continue;
      try {
        await activateSubscription(sub._id, { actor, req });
        resumed++;
        await notify(sub.user, {
          type: 'subscription.kill_switch_lifted',
          title: 'Copying has restarted',
          body: 'The safety pause is over and your strategy is copying again.',
          data: { subscriptionId: String(sub._id) },
          email: true,
        });
      } catch (err) {
        logger.error(
          { err: err.message, subscriptionId: String(sub._id) },
          'Kill switch restart failed',
        );
      }
    }
  }
  return { paused, resumed };
}

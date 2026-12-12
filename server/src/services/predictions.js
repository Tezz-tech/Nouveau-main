import {
  FREE_MAX_CONFIDENCE,
  advancePrediction,
  checkPrediction,
  predictionInputSchema,
  resultAt,
  summarise,
} from '@nouveau/shared/predictions';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getPrices } from '../integrations/prices/index.js';
import { Prediction, Watchlist } from '../models/Prediction.js';
import { Bot } from '../models/Bot.js';
import { User } from '../models/User.js';
import { Subscription } from '../models/Subscription.js';
import { Payment } from '../models/Payment.js';
import { emitToUser, emitToAdmins } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { getSettings } from './settings.js';
import { effectiveControl, logEvent } from './bots.js';
import { currentVersions } from './disclosures.js';
import { assertPayCurrency, chargeFor, newReference, openCheckout } from './billing.js';

const MIN = 60_000;
const DAY = 86_400_000;
const MAX_PER_BOT_PER_HOUR = 60;

// ---------- who may see what ----------

/**
 * What a prediction looks like to a viewer. `full` sees everything as it happens. `preview` sees a
 * prediction only after the preview delay, and its levels and reasoning stay hidden until the
 * prediction has resolved. The public sees resolved predictions only.
 * A call at or below FREE_MAX_CONFIDENCE is free: a `preview` viewer gets it live and in full.
 */
export function viewOf(p, requested, { now = new Date(), delayMinutes = 60 } = {}) {
  const free = p.confidence <= FREE_MAX_CONFIDENCE;
  const access = requested === 'preview' && free ? 'full' : requested;
  if (access === 'public' && !p.resolved) return null;
  if (access === 'preview' && now.getTime() < p.publishedAt.getTime() + delayMinutes * MIN)
    return null;
  const locked = access === 'preview' && !p.resolved;
  const out = {
    id: String(p._id),
    bot: String(p.bot?._id ?? p.bot),
    botName: p.bot?.name,
    symbol: p.symbol,
    timeframe: p.timeframe,
    direction: p.direction,
    confidence: p.confidence,
    free,
    publishedAt: p.publishedAt,
    validUntil: p.validUntil,
    status: p.status,
    resolved: p.resolved,
    triggeredAt: p.triggeredAt,
    outcome: p.resolved ? p.outcome : undefined,
    invalidation: p.invalidation?.at
      ? { at: p.invalidation.at, reason: p.invalidation.reason }
      : undefined,
    overridden: p.override?.at
      ? { at: p.override.at, reason: p.override.reason, was: p.override.from }
      : undefined,
    locked,
  };
  if (!locked) {
    out.entryZone = { from: p.entryZone.from, to: p.entryZone.to };
    out.stopLoss = p.stopLoss;
    out.takeProfits = p.takeProfits;
    out.rationale = p.rationale;
    out.chartAnnotations = p.chartAnnotations;
  }
  return out;
}

/** Does this user get predictions at all, and in full or as a delayed preview? */
export async function accessFor(user, settings) {
  if (user.predictions?.planExpiresAt && user.predictions.planExpiresAt > new Date()) return 'full';
  if (
    settings.predictionsIncludedWithSubscription &&
    (await Subscription.exists({ user: user._id, status: 'active' }))
  )
    return 'full';
  return 'preview';
}

const hasCurrentDisclaimer = (user, version) =>
  user.acceptances?.some((a) => a.doc === 'predictions' && a.version === version);

/**
 * Every predictions route starts here. People who are not in Pro mode, countries where the
 * feature is off and a global off switch all get a plain "not found": the feature is not even
 * hinted at. The versioned disclaimer must be accepted before anything is shown.
 */
export async function gate(userId, { needDisclaimer = true } = {}) {
  const [user, settings] = await Promise.all([User.findById(userId), getSettings()]);
  if (
    !user ||
    user.experienceMode !== 'pro' ||
    !settings.predictionsEnabled ||
    settings.predictionsBlockedCountries.includes(user.country)
  )
    throw new AppError(404, 'not_found', 'Not found.');
  const version = (await currentVersions()).predictions;
  if (needDisclaimer && !hasCurrentDisclaimer(user, version))
    throw new AppError(
      403,
      'disclaimer_required',
      'Please read and accept the predictions disclaimer first.',
      { version },
    );
  return { user, settings, access: await accessFor(user, settings) };
}

/** Ids of Pro users who should receive predictions live, in full. */
async function entitledUserIds(settings) {
  if (!settings.predictionsEnabled) return [];
  const now = new Date();
  const base = {
    experienceMode: 'pro',
    status: 'active',
    country: { $nin: settings.predictionsBlockedCountries },
    acceptances: {
      $elemMatch: { doc: 'predictions', version: (await currentVersions()).predictions },
    },
  };
  const paid = await User.find({ ...base, 'predictions.planExpiresAt': { $gt: now } }).select(
    '_id',
  );
  let ids = paid.map((u) => String(u._id));
  if (settings.predictionsIncludedWithSubscription) {
    const subbed = await Subscription.distinct('user', { status: 'active' });
    const more = await User.find({ ...base, _id: { $in: subbed } }).select('_id');
    ids = [...new Set([...ids, ...more.map((u) => String(u._id))])];
  }
  return ids;
}

// ---------- publishing (from bots) ----------

export async function publishPrediction(bot, raw) {
  const settings = await getSettings();
  const control = await effectiveControl(bot);
  if (control.mode === 'halt' || !bot.enabled)
    throw new AppError(423, 'bot_halted', 'This bot is halted and cannot publish.');

  const parsed = predictionInputSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(422, 'invalid_prediction', 'The prediction is not valid.', {
      issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  const allowed = bot.symbols.length
    ? settings.predictionsSymbols.filter((s) => bot.symbols.includes(s))
    : settings.predictionsSymbols;
  const problems = checkPrediction(parsed.data, {
    symbols: allowed,
    timeframes: settings.predictionsTimeframes,
  });
  if (problems.length)
    throw new AppError(422, 'invalid_prediction', 'The prediction is not valid.', {
      issues: problems,
    });

  const recent = await Prediction.countDocuments({
    bot: bot._id,
    publishedAt: { $gt: new Date(Date.now() - 60 * MIN) },
  });
  if (recent >= MAX_PER_BOT_PER_HOUR)
    throw new AppError(429, 'too_many_predictions', 'This bot is publishing too fast.');

  const p = await Prediction.create({
    ...parsed.data,
    bot: bot._id,
    strategy: bot.strategy,
    publishedAt: new Date(),
  });
  await logEvent(bot, 'info', {
    message: `Published ${p.symbol} ${p.direction}`,
    predictionId: String(p._id),
  });
  emitToAdmins('prediction:new', { id: String(p._id), symbol: p.symbol, bot: bot.name });
  await broadcast('prediction:new', p, settings, { alertKind: 'newPredictions' });
  return p;
}

/** A bot may withdraw a prediction only while it is still pending (nobody can be in a trade on it). */
export async function invalidatePrediction(bot, id, reason) {
  const p = await Prediction.findOneAndUpdate(
    { _id: id, bot: bot._id, status: 'pending' },
    {
      status: 'invalidated',
      resolved: true,
      invalidation: { at: new Date(), reason, by: 'bot' },
      'outcome.resolvedAt': new Date(),
    },
    { new: true },
  );
  if (!p) {
    const exists = await Prediction.exists({ _id: id, bot: bot._id });
    throw new AppError(
      exists ? 409 : 404,
      exists ? 'not_invalidatable' : 'not_found',
      exists
        ? 'Only a prediction that has not triggered yet can be invalidated.'
        : 'Prediction not found.',
    );
  }
  await logEvent(bot, 'info', { message: `Invalidated ${p.symbol}`, reason });
  await broadcast('prediction:updated', p, await getSettings(), { alertKind: 'statusChanges' });
  return p;
}

/** Push to everyone entitled, and notify those watching the symbol. */
async function broadcast(event, p, settings, { alertKind }) {
  const ids = await entitledUserIds(settings);
  const view = viewOf(p, 'full');
  for (const id of ids) emitToUser(id, event, view);
  if (!ids.length) return;
  const watchers = await Watchlist.find({
    user: { $in: ids },
    symbols: p.symbol,
    [`alerts.${alertKind}`]: true,
    'alerts.minConfidence': { $lte: p.confidence },
  });
  const isNew = event === 'prediction:new';
  for (const w of watchers) {
    await notify(w.user, {
      type: isNew ? 'prediction.new' : 'prediction.status',
      title: isNew
        ? `New ${p.symbol} ${p.direction} prediction`
        : `${p.symbol} ${p.direction} prediction: ${p.status.replace('_', ' ')}`,
      body: isNew
        ? `Confidence ${p.confidence}. Not financial advice: trading involves risk.`
        : 'Not financial advice: trading involves risk.',
      data: { predictionId: String(p._id) },
      email: w.alerts.email,
    });
  }
}

// ---------- grading ----------

/**
 * Grade every open prediction against the price feed. Safe to run any number of times: each
 * update only applies if the prediction is still in the state it was read in, and candles
 * already graded are skipped.
 * @param {Date} [now]
 */
export async function evaluatePredictions(now = new Date()) {
  const settings = await getSettings();
  const open = await Prediction.find({ resolved: false }).limit(1000);
  const prices = getPrices();
  const to = Math.floor(now.getTime() / MIN) * MIN; // whole minutes only
  const bySymbol = new Map();
  for (const p of open) bySymbol.set(p.symbol, [...(bySymbol.get(p.symbol) ?? []), p]);

  const summary = { checked: open.length, changed: 0, resolved: 0, errors: 0 };
  for (const [symbol, list] of bySymbol) {
    const from = Math.min(...list.map((p) => (p.lastEvaluatedAt ?? p.publishedAt).getTime()));
    let candles;
    try {
      candles = await prices.candles(symbol, Math.floor(from / MIN) * MIN, to);
    } catch (err) {
      summary.errors++;
      logger.warn({ err: err.message, symbol }, 'Price feed failed; will retry');
      continue;
    }
    for (const p of list) {
      try {
        const next = advancePrediction(p, candles, now);
        const changed = next.status !== p.status || next.resolved;
        const update = {
          status: next.status,
          resolved: next.resolved,
          reached: next.reached,
          triggeredAt: next.triggeredAt ?? undefined,
          lastEvaluatedAt: next.lastEvaluatedAt ?? undefined,
          ...(next.outcome && { outcome: next.outcome }),
        };
        const saved = await Prediction.findOneAndUpdate(
          { _id: p._id, resolved: false, status: p.status },
          update,
          { new: true },
        );
        if (!saved || !changed) continue;
        summary.changed++;
        if (next.resolved) summary.resolved++;
        emitToAdmins('prediction:updated', { id: String(p._id), status: saved.status });
        await broadcast('prediction:updated', saved, settings, { alertKind: 'statusChanges' });
      } catch (err) {
        summary.errors++;
        logger.error({ err: err.message, predictionId: String(p._id) }, 'Grading failed');
      }
    }
  }
  return summary;
}

// ---------- reading ----------

const bounded = (n, d = 30) => Math.min(Math.max(Number(n) || d, 1), 100);

export async function listForUser(ctx, q = {}) {
  const { access, settings } = ctx;
  const now = new Date();
  const filter = {};
  if (q.symbol) filter.symbol = q.symbol;
  if (q.timeframe) filter.timeframe = q.timeframe;
  if (q.bot) filter.bot = q.bot;
  if (q.status) filter.status = q.status;
  if (q.minConfidence) filter.confidence = { $gte: Number(q.minConfidence) };
  if (q.open === 'true') filter.resolved = false;
  if (q.before) filter.publishedAt = { $lt: new Date(q.before) };
  if (access === 'preview')
    // Free calls (confidence at or below the line) are live; stronger ones appear after the delay.
    filter.$and = [
      {
        $or: [
          { confidence: { $lte: FREE_MAX_CONFIDENCE } },
          {
            publishedAt: {
              $lte: new Date(now.getTime() - settings.predictionsPreviewDelayMinutes * MIN),
            },
          },
        ],
      },
    ];
  const rows = await Prediction.find(filter)
    .sort({ publishedAt: -1 })
    .limit(bounded(q.limit) + 1)
    .populate('bot', 'name');
  const limit = bounded(q.limit);
  const page = rows.slice(0, limit);
  return {
    access,
    previewDelayMinutes: settings.predictionsPreviewDelayMinutes,
    items: page
      .map((p) => viewOf(p, access, { now, delayMinutes: settings.predictionsPreviewDelayMinutes }))
      .filter(Boolean),
    next: rows.length > limit ? page.at(-1).publishedAt : null,
  };
}

export async function getForUser(ctx, id) {
  const p = await Prediction.findById(id).populate('bot', 'name');
  const v =
    p && viewOf(p, ctx.access, { delayMinutes: ctx.settings.predictionsPreviewDelayMinutes });
  if (!v) throw new AppError(404, 'not_found', 'Prediction not found.');
  return v;
}

/** Candles around a prediction for its chart. Only when the levels are visible to the viewer. */
export async function chartFor(ctx, id) {
  const view = await getForUser(ctx, id);
  if (view.locked) return { locked: true, candles: [] };
  const p = await Prediction.findById(id);
  const start = p.publishedAt.getTime() - 3 * 3_600_000;
  const end = Math.min(Date.now(), (p.outcome?.resolvedAt ?? p.validUntil).getTime() + 60 * MIN);
  const candles = await getPrices().candles(p.symbol, Math.floor(start / MIN) * MIN, end);
  // Thin to at most ~400 points so the chart stays light on a phone.
  const step = Math.max(1, Math.ceil(candles.length / 400));
  const out = [];
  for (let i = 0; i < candles.length; i += step) {
    const chunk = candles.slice(i, i + step);
    out.push({
      t: Math.floor(chunk[0].t / 1000),
      open: chunk[0].open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk.at(-1).close,
    });
  }
  return { locked: false, candles: out };
}

/** The track record. Everything is in it: losses, expiries and withdrawn predictions. */
export async function trackRecord({ publicOnly = false } = {}) {
  const rows = await Prediction.find({}).select(
    'status resolved symbol timeframe publishedAt outcome bot',
  );
  const list = publicOnly ? rows.filter((p) => p.resolved) : rows;
  const since = Date.now() - 90 * DAY;
  return {
    allTime: summarise(list.map((p) => p.toObject())),
    last90Days: summarise(
      list.filter((p) => p.publishedAt.getTime() >= since).map((p) => p.toObject()),
    ),
    updatedAt: new Date(),
  };
}

/** Resolved predictions, newest first, including every loss and expiry. */
export async function history({ before, limit, publicOnly }) {
  const rows = await Prediction.find({
    resolved: true,
    ...(before ? { publishedAt: { $lt: new Date(before) } } : {}),
  })
    .sort({ publishedAt: -1 })
    .limit(bounded(limit))
    .populate('bot', 'name');
  return rows.map((p) => viewOf(p, publicOnly ? 'public' : 'full'));
}

// ---------- watchlist and prices ----------

export async function getWatchlist(userId) {
  const w = await Watchlist.findOne({ user: userId });
  return {
    symbols: w?.symbols ?? [],
    alerts: w?.alerts ?? {
      newPredictions: true,
      statusChanges: true,
      minConfidence: 0,
      email: false,
    },
  };
}

export async function saveWatchlist(userId, patch, settings) {
  const symbols = patch.symbols?.filter((s) => settings.predictionsSymbols.includes(s));
  const update = {};
  if (symbols) update.symbols = [...new Set(symbols)];
  for (const [k, v] of Object.entries(patch.alerts ?? {})) update[`alerts.${k}`] = v;
  await Watchlist.updateOne({ user: userId }, update, { upsert: true });
  return getWatchlist(userId);
}

export async function pricesFor(symbols, settings) {
  const ok = symbols.filter((s) => settings.predictionsSymbols.includes(s)).slice(0, 20);
  return getPrices().latest(ok);
}

// ---------- the predictions plan ----------

export async function planStatus(user, settings) {
  return {
    access: await accessFor(user, settings),
    expiresAt: user.predictions?.planExpiresAt ?? null,
    priceUsdCents: settings.predictionsMonthlyUsdCents,
    includedWithSubscription: settings.predictionsIncludedWithSubscription,
    previewDelayMinutes: settings.predictionsPreviewDelayMinutes,
  };
}

/** Start paying for 30 days of live predictions. Card or crypto, like any other payment. */
export async function startPlanCheckout(user, { provider, payCurrency }, req) {
  const { settings } = await gate(user._id);
  if (!settings.predictionsMonthlyUsdCents)
    throw new AppError(409, 'no_plan', 'The predictions plan is not available right now.');
  assertPayCurrency(provider, payCurrency);
  const account = await User.findById(user._id).select('email');
  const now = new Date();
  const existing = await Payment.findOne({
    user: user._id,
    purpose: 'predictions',
    provider,
    status: { $in: ['initialized', 'pending'] },
    expiresAt: { $gt: now },
    ...(provider === 'nowpayments' ? { 'crypto.payCurrency': payCurrency } : {}),
  });
  if (existing?.checkoutUrl || existing?.crypto?.payAddress) return existing;
  const usdCents = settings.predictionsMonthlyUsdCents;
  const payment = await Payment.create({
    user: user._id,
    provider,
    purpose: 'predictions',
    kind: 'predictions',
    usdCents,
    ...chargeFor(provider, usdCents, settings.usdNgnRate),
    reference: newReference(),
    expiresAt: new Date(now.getTime() + settings.paymentWindowMinutes * MIN),
  });
  return openCheckout(payment, account, { payCurrency }, settings, req);
}

/** Called by billing when a predictions payment succeeds. Adds 30 days from the later of now and the current end. */
export async function fulfilPredictionsPayment(payment) {
  const user = await User.findById(payment.user);
  const start =
    user.predictions?.planExpiresAt > new Date() ? user.predictions.planExpiresAt : new Date();
  const end = new Date(start.getTime() + 30 * DAY);
  await User.updateOne({ _id: user._id }, { 'predictions.planExpiresAt': end });
  await audit(null, {
    action: 'predictions.plan_paid',
    target: { kind: 'user', id: user._id },
    after: { planExpiresAt: end, paymentId: String(payment._id) },
  });
  await notify(user._id, {
    type: 'payment.succeeded',
    title: 'Live predictions are on',
    body: `You have live access until ${end.toDateString()}.`,
    email: true,
  });
}

// ---------- admin ----------

/** Accuracy per bot, from the same figures the public sees. */
export async function botAccuracy() {
  const bots = await Bot.find().select('name strategy');
  const rows = await Prediction.find({}).select(
    'status resolved symbol timeframe publishedAt outcome bot',
  );
  return bots.map((b) => ({
    bot: String(b._id),
    name: b.name,
    ...summarise(rows.filter((p) => String(p.bot) === String(b._id)).map((p) => p.toObject())),
  }));
}

/**
 * Super admin only: correct a grade by hand, with a reason. The platform's own grade is kept in
 * `override.from`, the change is audited, and the view marks the prediction as overridden.
 */
export async function overridePrediction(actor, id, { status, reason }, req) {
  const p = await Prediction.findById(id);
  if (!p) throw new AppError(404, 'not_found', 'Prediction not found.');
  const before = { status: p.status, outcome: p.outcome?.toObject?.() };
  const n = Number(status.match(/^tp(\d)_hit$/)?.[1] ?? 0);
  p.override = { by: actor, at: new Date(), reason, from: p.override?.from ?? p.status };
  p.status = status;
  p.resolved = true;
  p.reached = n;
  p.outcome = {
    resolvedAt: new Date(),
    hitLevel: status === 'sl_hit' ? 'sl' : n ? `tp${n}` : status,
    ...(status === 'sl_hit'
      ? { resultR: -1, resultPips: resultAt(p, p.stopLoss).resultPips }
      : n
        ? resultAt(p, p.takeProfits[n - 1])
        : { resultR: 0, resultPips: 0 }),
  };
  if (status === 'invalidated') p.invalidation = { at: new Date(), reason, by: 'admin' };
  await p.save();
  await audit(req, {
    actor,
    action: 'prediction.overridden',
    target: { kind: 'prediction', id: p._id },
    before,
    after: { status, outcome: p.outcome.toObject() },
    meta: { reason },
  });
  emitToAdmins('prediction:updated', { id: String(p._id), status });
  return p;
}

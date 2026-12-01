import { STRATEGY_DEFS } from '@nouveau/shared/seed';
import { AppError } from '../lib/errors.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { userFacing } from '../integrations/metaapi/errors.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Strategy } from '../models/Strategy.js';
import { Subscription } from '../models/Subscription.js';
import { audit } from './audit.js';
import { pauseSubscription } from './subscriptions.js';

const gwError = (err) =>
  new AppError(502, err.code ?? 'unknown', userFacing(err.code).message, {
    fix: userFacing(err.code).fix,
  });

/** Fields visible to the public. Never exposes the master account, CopyFactory id or bot. */
export function publicStrategy(s) {
  return {
    id: String(s._id),
    slug: s.slug,
    name: s.name,
    tagline: s.tagline,
    description: s.description,
    whatItDoes: s.whatItDoes,
    badMonth: s.badMonth,
    riskLevel: s.riskLevel,
    markets: s.markets,
    timeframe: s.timeframe,
    style: s.style,
    plans: s.plans,
    performanceFeePct: s.performanceFeePct,
    minAccountBalanceUsdCents: s.minAccountBalanceUsdCents,
    recommendedMultiplier: s.recommendedMultiplier,
    copiers: s.copiers,
    onPause: s.onPause,
    status: s.status,
    stats: s.stats,
  };
}

export const listPublicStrategies = async () =>
  (await Strategy.find({ status: 'live', visibility: 'public' }).sort({ riskLevel: 1 })).map(
    publicStrategy,
  );

/**
 * The marketing site's view of each live strategy: the track record the strategy has really
 * produced, in one payload. Closed trades are held back by the delay setting so the public page
 * never shows a trade a copier could still be in. A strategy with no track record yet is left out.
 */
export async function showcase(now = new Date()) {
  const { getSettings } = await import('./settings.js');
  const { drawdownSeries } = await import('@nouveau/shared/stats');
  const delayS = (await getSettings()).publicTradesDelayHours * 3600;
  const cutoff = Math.floor(now.getTime() / 1000) - delayS;
  const rows = await Strategy.find({ status: 'live', visibility: 'public' }).sort({ riskLevel: 1 });
  return rows
    .map((row) => {
      const s = row.toObject();
      const st = s.stats ?? {};
      if (!st.equity?.length || !st.trades) return null;
      return {
        slug: s.slug,
        sample: Boolean(st.isSample),
        name: s.name,
        tagline: s.tagline,
        riskLevel: s.riskLevel,
        markets: s.markets,
        style: s.style,
        timeframe: s.timeframe,
        minBalanceUsd: Math.round((s.minAccountBalanceUsdCents ?? 0) / 100),
        plans: s.plans.map((p) => ({ interval: p.interval, priceUsdCents: p.priceUsdCents })),
        performanceFeePct: s.performanceFeePct,
        copiers: s.copiers,
        whatItDoes: s.whatItDoes,
        badMonth: s.badMonth,
        equity: st.equity,
        drawdown: drawdownSeries(st.equity),
        monthly: st.monthly ?? [],
        distribution: st.distribution ?? [],
        recentTrades: (st.recentTrades ?? [])
          .filter((t) => t.closedAt <= cutoff)
          .sort((a, b) => b.closedAt - a.closedAt)
          .slice(0, 12),
        stats: {
          totalReturnPct: st.totalReturnPct,
          last12MonthsReturnPct: st.last12MonthsReturnPct,
          maxDrawdownPct: st.maxDrawdownPct,
          winRatePct: st.winRatePct,
          profitFactor: st.profitFactor,
          trades: st.trades,
          avgHoldMin: st.avgHoldMin,
          bestMonth: st.bestMonth,
          worstMonth: st.worstMonth,
          profitableMonthsPct: st.profitableMonthsPct,
        },
      };
    })
    .filter(Boolean);
}

export async function getPublicStrategy(slug) {
  const s = await Strategy.findOne({
    slug,
    status: { $in: ['live', 'paused'] },
    visibility: 'public',
  });
  if (!s) throw new AppError(404, 'not_found', 'Strategy not found.');
  return publicStrategy(s);
}

/** Provision a master (PROVIDER) account. The password goes to MetaApi and is not stored. */
export async function createMaster(
  actor,
  { label, platform, server, login, password, broker },
  req,
) {
  let provisioned;
  try {
    provisioned = await getMetaApi().provisionMaster({
      name: `nouveau-master-${label}`,
      platform,
      server,
      login: String(login),
      password,
    });
  } catch (err) {
    throw gwError(err);
  }
  const master = await MasterAccount.create({
    label,
    platform,
    server,
    broker,
    metaApiAccountId: provisioned.metaApiAccountId,
    connectionState: 'deploying',
  });
  await audit(req, {
    actor,
    action: 'master.created',
    target: { kind: 'master_account', id: master._id },
    after: { label, platform, server },
  });
  return master;
}

/** Create a strategy bound to a master account, and its CopyFactory counterpart. */
export async function createStrategy(actor, input, req) {
  const master = await MasterAccount.findById(input.masterAccountId);
  if (!master) throw new AppError(404, 'not_found', 'Master account not found.');
  if (master.strategy)
    throw new AppError(409, 'master_in_use', 'That master account already runs a strategy.');
  if (await Strategy.exists({ slug: input.slug }))
    throw new AppError(409, 'slug_taken', 'A strategy with that slug already exists.');

  let strategyId;
  try {
    ({ strategyId } = await getMetaApi().createStrategy({
      name: input.name,
      description: input.description ?? input.tagline,
      masterMetaApiAccountId: master.metaApiAccountId,
      profile: STRATEGY_DEFS.find((d) => d.slug === input.slug)?.model, // used by the mock only
    }));
  } catch (err) {
    throw gwError(err);
  }
  const { masterAccountId: _ignored, ...fields } = input;
  const strategy = await Strategy.create({
    ...fields,
    masterAccount: master._id,
    copyFactoryStrategyId: strategyId,
    status: input.status ?? 'draft',
  });
  master.strategy = strategy._id;
  await master.save();
  await audit(req, {
    actor,
    action: 'strategy.created',
    target: { kind: 'strategy', id: strategy._id },
    after: { slug: strategy.slug, status: strategy.status },
  });
  return strategy;
}

export async function updateStrategy(actor, id, patch, req) {
  const strategy = await Strategy.findById(id);
  if (!strategy) throw new AppError(404, 'not_found', 'Strategy not found.');
  const before = strategy.toObject();
  const renamed =
    (patch.name && patch.name !== strategy.name) ||
    (patch.description && patch.description !== strategy.description);
  strategy.set(patch);
  await strategy.save();
  if (renamed && strategy.copyFactoryStrategyId) {
    await getMetaApi()
      .updateStrategy(strategy.copyFactoryStrategyId, {
        name: strategy.name,
        description: strategy.description,
      })
      .catch((err) => {
        throw gwError(err);
      });
  }
  await audit(req, {
    actor,
    action: 'strategy.updated',
    target: { kind: 'strategy', id: strategy._id },
    before: Object.fromEntries(Object.keys(patch).map((k) => [k, before[k]])),
    after: patch,
  });
  return strategy;
}

/**
 * Publish, pause or retire a strategy. Pausing or retiring stops copying for every active
 * subscriber (reason `admin`), following the strategy's `onPause` policy for open positions.
 */
export async function setStrategyStatus(actor, id, status, req) {
  const strategy = await Strategy.findById(id);
  if (!strategy) throw new AppError(404, 'not_found', 'Strategy not found.');
  if (status === 'live' && !strategy.copyFactoryStrategyId)
    throw new AppError(409, 'no_master', 'Link a master account before publishing.');
  const before = strategy.status;
  strategy.status = status;
  await strategy.save();
  let paused = 0;
  if (status === 'paused' || status === 'retired') {
    const subs = await Subscription.find({
      strategy: strategy._id,
      status: { $in: ['active', 'past_due'] },
    });
    for (const sub of subs) {
      await pauseSubscription(sub._id, 'admin', { actor, req });
      paused++;
    }
  }
  await audit(req, {
    actor,
    action: 'strategy.status_changed',
    target: { kind: 'strategy', id: strategy._id },
    before: { status: before },
    after: { status },
    meta: { pausedSubscriptions: paused },
  });
  return { strategy, paused };
}

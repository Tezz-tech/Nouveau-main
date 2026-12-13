/**
 * Copies a strategy's master account (on MetaTrader) onto the cTrader accounts that follow it.
 * Each pass compares what the master holds now with what we have already copied, so a missed or
 * repeated pass does no harm. If the master cannot be read, nothing is opened or closed.
 */
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';
import { getAgentBroker } from '../integrations/agentBroker.js';
import { getCtrader } from '../integrations/ctrader/index.js';
import { symbolKey } from '../integrations/ctrader/live.js';
import { closeCopies, credentials } from '../integrations/ctrader/adapter.js';
import { CtraderFollow, CtraderPosition } from '../models/Ctrader.js';
import { Strategy } from '../models/Strategy.js';
import { MasterAccount } from '../models/MasterAccount.js';

async function readMaster(strategyId) {
  const strategy = await Strategy.findOne({ copyFactoryStrategyId: strategyId });
  const master = strategy?.masterAccount && (await MasterAccount.findById(strategy.masterAccount));
  if (!master) return null;
  const broker = getAgentBroker();
  const [info, raw] = await Promise.all([
    broker.info(master.metaApiAccountId),
    broker.positions(master.metaApiAccountId),
  ]);
  return {
    equity: info.equity,
    positions: raw.map((p) => ({
      id: String(p.id),
      symbol: symbolKey(p.symbol),
      side: p.side ?? (p.type === 'POSITION_TYPE_SELL' ? 'sell' : 'buy'),
      lots: p.volume,
      currentPrice: p.currentPrice ?? p.openPrice,
      stopLoss: p.stopLoss,
      takeProfit: p.takeProfit,
      openTime: p.time ? new Date(p.time) : null,
    })),
  };
}

/** US dollars lost per unit if the stop is hit, for pairs quoted in dollars or based on them. */
function lossPerUnit(p) {
  const distance = Math.abs(p.currentPrice - p.stopLoss);
  if (p.symbol.endsWith('USD')) return distance;
  if (p.symbol.startsWith('USD')) return distance / p.currentPrice;
  return null;
}

/** Order size in the protocol's units, or a reason not to take the trade. */
export function sizeCopy({ position, spec, masterEquity, equity, settings }) {
  const lots =
    settings.tradeSizing?.mode === 'fixedVolume'
      ? settings.tradeSizing.volume
      : position.lots * (equity / masterEquity) * (settings.multiplier ?? 1);
  let volume = lots * spec.lotSize;
  if (settings.maxRiskPerTradePct) {
    const perUnit = position.stopLoss ? lossPerUnit(position) : null;
    if (!perUnit) return { skip: 'No stop loss to measure your per-trade limit against.' };
    const maxUnits = (equity * settings.maxRiskPerTradePct) / 100 / perUnit;
    volume = Math.min(volume, maxUnits * 100);
  }
  volume = Math.floor(volume / spec.stepVolume + 1e-6) * spec.stepVolume;
  if (volume < spec.minVolume) return { skip: 'Too small for this account’s size and limits.' };
  return { volume: Math.min(volume, spec.maxVolume || volume) };
}

const differs = (a, b) => Math.abs((a ?? 0) - (b ?? 0)) > 1e-6;
const round = (value, digits) => (value ? Number(value.toFixed(digits)) : undefined);

async function copyOne(follow, master) {
  const ct = getCtrader();
  const { accountKey, strategyId, settings = {} } = follow;
  const acc = await credentials(accountKey);
  const account = await ct.trader(acc);

  const limit = settings.maxDrawdownPct;
  if (limit && follow.startEquity && account.equity <= follow.startEquity * (1 - limit / 100)) {
    // Stop first, so nothing new is copied even if a close has to be retried next pass.
    follow.stoppedAt = new Date();
    await follow.save();
    await closeCopies(accountKey, strategyId, acc);
    await settleClosed(accountKey, strategyId, acc);
    return;
  }

  await settleClosed(accountKey, strategyId, acc);
  const rows = await CtraderPosition.find({ accountKey, strategyId });
  const known = new Map(rows.map((r) => [r.masterPositionId, r]));
  const held = new Map((await ct.positions(acc)).map((p) => [p.positionId, p]));
  const stillOpen = new Set(master.positions.map((p) => p.id));

  for (const row of rows) {
    if (row.status === 'open' && !stillOpen.has(row.masterPositionId) && held.has(row.positionId))
      await ct.close(acc, { positionId: row.positionId, volume: held.get(row.positionId).volume });
  }

  const filter = settings.symbolFilter?.map(symbolKey);
  const wanted = master.positions.filter((p) => !filter?.length || filter.includes(p.symbol));
  const names = [...new Set(wanted.map((p) => p.symbol))];
  const symbols = names.length ? await ct.symbols(acc, names) : new Map();

  for (const p of wanted) {
    const spec = symbols.get(p.symbol);
    const row = known.get(p.id);
    const stopLoss = spec ? round(p.stopLoss, spec.digits) : undefined;
    const takeProfit = spec ? round(p.takeProfit, spec.digits) : undefined;
    // An order sent just before a crash or a lost connection: adopt it and protect it.
    if (row?.status === 'opening' && spec) {
      const found = [...held.values()].find((x) => x.label === tag(p.id));
      if (found) {
        await record(row, spec, found, found.volume);
        const { positionId, volume } = found;
        await protect({ acc, row, positionId, volume, stopLoss, takeProfit });
      }
      continue;
    }
    if (row) {
      const moved = differs(stopLoss, row.stopLoss) || differs(takeProfit, row.takeProfit);
      if (spec && row.status === 'open' && held.has(row.positionId) && moved) {
        await ct.amend(acc, { positionId: row.positionId, stopLoss, takeProfit });
        await CtraderPosition.updateOne({ _id: row._id }, { stopLoss, takeProfit });
      }
      continue;
    }
    // A trade the master already held when the customer joined is not copied late.
    if (p.openTime && p.openTime < follow.startedAt) continue;
    await openCopy({ follow, acc, account, master, p, spec, stopLoss, takeProfit });
  }
  await settleClosed(accountKey, strategyId, acc);
}

async function openCopy({ follow, acc, account, master, p, spec, stopLoss, takeProfit }) {
  const ct = getCtrader();
  const { accountKey, strategyId, settings = {} } = follow;
  const sized = spec
    ? sizeCopy({ position: p, spec, masterEquity: master.equity, equity: account.equity, settings })
    : { skip: 'Your broker does not offer this market.' };
  let row;
  try {
    // Claimed before the order goes out: a crash leaves an "opening" row, never a second order.
    row = await CtraderPosition.create({
      accountKey,
      strategyId,
      masterPositionId: p.id,
      symbol: p.symbol,
      side: p.side,
      status: sized.skip ? 'skipped' : 'opening',
      note: sized.skip,
    });
  } catch (err) {
    if (err.code === 11000) return;
    throw err;
  }
  if (sized.skip) return;

  let order;
  try {
    order = await ct.open(acc, {
      symbolId: spec.id,
      side: p.side,
      volume: sized.volume,
      label: tag(p.id),
    });
  } catch (err) {
    // A lost reply does not mean a lost order: look for it before giving up.
    const found = (await ct.positions(acc)).find((x) => x.label === tag(p.id));
    if (!found) {
      await CtraderPosition.updateOne({ _id: row._id }, { status: 'skipped', note: err.message });
      return;
    }
    order = { positionId: found.positionId, price: found.price };
  }
  await record(row, spec, order, sized.volume);
  await protect({
    acc,
    row,
    positionId: order.positionId,
    volume: sized.volume,
    stopLoss,
    takeProfit,
  });
}

const tag = (masterPositionId) => `nv:${masterPositionId}`;

const record = (row, spec, order, volume) =>
  CtraderPosition.updateOne(
    { _id: row._id },
    {
      status: 'open',
      positionId: order.positionId,
      volume: volume / spec.lotSize,
      protocolVolume: volume,
      openPrice: order.price,
      openTime: new Date(),
    },
  );

/** Put the stop on a new copy. A trade whose stop cannot be set is closed at once. */
async function protect({ acc, row, positionId, volume, stopLoss, takeProfit }) {
  if (!stopLoss && !takeProfit) return;
  const ct = getCtrader();
  try {
    await ct.amend(acc, { positionId, stopLoss, takeProfit });
    await CtraderPosition.updateOne({ _id: row._id }, { stopLoss, takeProfit });
  } catch (err) {
    logger.warn({ err: err.message }, 'cTrader stop refused: closing the trade');
    await ct.close(acc, { positionId, volume });
  }
}

/** Mark positions that are no longer open on the follower, with what they made or lost. */
async function settleClosed(accountKey, strategyId, acc) {
  const rows = await CtraderPosition.find({ accountKey, strategyId, status: 'open' });
  if (!rows.length) return;
  const ct = getCtrader();
  const held = new Set((await ct.positions(acc)).map((p) => p.positionId));
  const gone = rows.filter((r) => !held.has(r.positionId));
  if (!gone.length) return;
  const from = new Date(Math.min(...gone.map((r) => r.openTime.getTime())) - 60_000);
  const deals = await ct.closedDeals(acc, from);
  for (const row of gone) {
    const mine = deals.filter((d) => d.positionId === row.positionId);
    if (!mine.length) continue; // the broker has not reported it yet: try again next pass
    const sum = (k) => mine.reduce((a, d) => a + d[k], 0);
    await CtraderPosition.updateOne(
      { _id: row._id },
      {
        status: 'closed',
        closeTime: mine.at(-1).time,
        closePrice: mine.at(-1).price,
        profit: sum('profit'),
        swap: sum('swap'),
        commission: sum('commission'),
      },
    );
  }
}

/** One pass over everything being copied to cTrader. */
export async function runCopier() {
  const follows = await CtraderFollow.find({
    $or: [{ active: true }, { stoppedAt: { $exists: true } }],
  });
  const masters = new Map();
  let failed = 0;
  for (const follow of follows) {
    try {
      if (follow.stoppedAt) {
        // Stopped by the loss limit: only finish closing and recording.
        const open = await CtraderPosition.exists({
          accountKey: follow.accountKey,
          strategyId: follow.strategyId,
          status: 'open',
        });
        if (!open) continue;
        const acc = await credentials(follow.accountKey);
        await closeCopies(follow.accountKey, follow.strategyId, acc);
        await settleClosed(follow.accountKey, follow.strategyId, acc);
        continue;
      }
      if (!masters.has(follow.strategyId))
        masters.set(follow.strategyId, await readMaster(follow.strategyId));
      const master = masters.get(follow.strategyId);
      if (master?.equity > 0) await copyOne(follow, master);
    } catch (err) {
      failed++;
      logger.warn({ err: err.message, account: follow.accountKey }, 'cTrader copy pass failed');
      await CtraderFollow.updateOne({ _id: follow._id }, { lastError: err.message });
    }
  }
  // Positions left open after a customer paused still need their results recorded when they close.
  for (const follow of await CtraderFollow.find({ active: false, stoppedAt: { $exists: false } })) {
    const key = { accountKey: follow.accountKey, strategyId: follow.strategyId };
    if (!(await CtraderPosition.exists({ ...key, status: 'open' }))) continue;
    try {
      await settleClosed(key.accountKey, key.strategyId, await credentials(key.accountKey));
    } catch (err) {
      logger.warn({ err: err.message, account: key.accountKey }, 'cTrader settle failed');
    }
  }
  return { follows: follows.length, failed };
}

/** Run the copier on a timer. A pass still running when the next is due is not doubled. */
export function startCtraderCopier(everyMs = env.CTRADER_COPY_SECONDS * 1000) {
  let running = false;
  const t = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runCopier();
    } catch (err) {
      logger.warn({ err: err.message }, 'cTrader copier failed');
    } finally {
      running = false;
    }
  }, everyMs);
  t.unref();
  logger.info('cTrader copier running');
  return () => clearInterval(t);
}

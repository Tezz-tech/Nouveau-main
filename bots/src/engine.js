import { TIMEFRAMES_MS, createContext, buildSignal, warmupBars } from '@nouveau/shared/strategy';

/**
 * One pass of the bot. Safe to run as often as you like: it only acts on a bar that has just
 * closed, and the platform refuses to handle the same (bar, direction, rules) twice, so a restart
 * can never turn one signal into two trades.
 *
 * Order of authority: the platform's kill switch and rules -> this bot's own risk checks ->
 * the platform's verdict (news blackout, AI) -> the executor. The AI never reaches the executor
 * except through a verdict that can only keep or shrink the size.
 */
export async function runOnce({ gw, executor, log = () => {}, now = Date.now() }) {
  const cfg = await gw.get('/config');
  if (!cfg.strategy) return { status: 'idle', reason: cfg.note ?? 'no rules' };
  if (!cfg.control.enabled || cfg.control.mode === 'halt') return { status: 'halted' };
  if (cfg.control.mode === 'close_only') return { status: 'close_only' };

  const def = cfg.strategy.def;
  const tf = TIMEFRAMES_MS[def.timeframe];
  const need = warmupBars(def) + 5;
  const count = Math.max(need + 50, 300);
  const { bars } = await gw.get(
    `/bars?symbol=${def.symbol}&timeframe=${def.timeframe}&count=${count}`,
  );
  if (bars.length < need)
    return { status: 'waiting', reason: `only ${bars.length} bars, need ${need}` };
  const i = bars.length - 1;
  if (bars[i].t + tf > now) return { status: 'waiting', reason: 'latest bar is still open' };
  // Only act on a bar that closed recently: after downtime, old signals are stale.
  if (now - (bars[i].t + tf) > tf / 2)
    return { status: 'stale', reason: 'latest bar closed too long ago' };

  const ctx = createContext(bars);
  const signal = buildSignal(def, ctx, i);
  if (!signal) return { status: 'no_signal' };

  let claim;
  try {
    claim = await gw.post('/signals/claim', {
      barTime: bars[i].t,
      signal: {
        direction: signal.direction,
        entryZone: signal.entryZone,
        stopLoss: signal.stopLoss,
        takeProfits: signal.takeProfits,
        met: signal.met,
        atr: signal.atr,
        riskDistance: signal.riskDistance,
        timeframe: signal.timeframe,
      },
      recentCloses: bars.slice(-60).map((b) => b.close),
    });
  } catch (err) {
    if (err.status === 409) return { status: 'already_handled' };
    throw err;
  }
  if (!claim.allowed) {
    log('signal not taken:', claim.action, claim.note ?? '');
    return { status: 'skipped', action: claim.action, note: claim.note };
  }

  // This bot's own limits, on top of the platform's.
  const account = await executor.account();
  if (account.openPositions >= def.risk.maxOpen) {
    await gw.post(`/signals/${claim.id}/finish`, {
      action: 'skipped_risk',
      note: 'Too many open positions.',
    });
    return { status: 'skipped', action: 'skipped_risk' };
  }
  if (account.dayLossPct != null && account.dayLossPct >= def.risk.dailyLossPct) {
    await gw.post(`/signals/${claim.id}/finish`, {
      action: 'skipped_risk',
      note: 'Daily loss limit reached.',
    });
    return { status: 'skipped', action: 'skipped_risk' };
  }

  const rationale = `${signal.met.join('; ')}. ${claim.rationale ?? ''}`
    .slice(0, 600)
    .padEnd(10, '.');
  const published = await gw.post('/predictions', {
    symbol: def.symbol,
    timeframe: def.timeframe,
    direction: signal.direction,
    entryZone: signal.entryZone,
    stopLoss: signal.stopLoss,
    takeProfits: signal.takeProfits,
    confidence: claim.confidence ?? 50,
    rationale,
    validUntil: new Date(signal.validUntilMs).toISOString(),
  });

  if (cfg.mode === 'paper' || executor.kind === 'paper') {
    await gw.post(`/signals/${claim.id}/finish`, {
      action: 'published',
      prediction: published.id,
      note: 'Paper mode: no order placed.',
    });
    return { status: 'published', predictionId: published.id };
  }

  const order = await executor.open({
    symbol: def.symbol,
    signal,
    riskPct: claim.riskPct,
    comment: `nv-${claim.id.slice(-8)}`,
  });
  if (!order.ok) {
    await gw.post(`/signals/${claim.id}/finish`, {
      action: 'order_failed',
      prediction: published.id,
      note: order.reason,
    });
    await gw.post('/events', {
      type: 'error',
      payload: { message: `Order not placed: ${order.reason}` },
    });
    return { status: 'order_failed', reason: order.reason };
  }
  await gw.post(`/signals/${claim.id}/finish`, {
    action: 'ordered',
    prediction: published.id,
    note: `${order.lots} lots in ${order.orders} order(s)`,
  });
  await gw.post('/events', {
    type: 'trade_opened',
    payload: { message: `${signal.direction} ${def.symbol} ${order.lots} lots`, orders: order.ids },
  });
  return { status: 'ordered', predictionId: published.id, lots: order.lots };
}

export async function heartbeat({ gw, executor, version, message }) {
  const a = await executor.account().catch(() => ({ openPositions: 0 }));
  return gw.post('/heartbeat', {
    version,
    status: 'ok',
    openPositions: a.openPositions ?? 0,
    ...(a.equity != null ? { equity: a.equity } : {}),
    ...(message ? { message } : {}),
  });
}

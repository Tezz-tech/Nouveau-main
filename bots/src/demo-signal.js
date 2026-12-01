#!/usr/bin/env node
/**
 * Demo only: fire one signal right now instead of waiting for the next bar to produce one. It goes
 * through the real path: the platform's news check and AI review (real Gemini when AI_MODE=live),
 * then the bot publishes the prediction. In paper mode no order is placed. Needs the demo stack
 * running (it writes .demo/bot.json). Usage: npm run demo:signal [buy|sell]
 */
import fs from 'node:fs';
import { createContext } from '@nouveau/shared/strategy';
import { createGateway } from './gateway.js';

const file = new URL('../../.demo/bot.json', import.meta.url);
if (!fs.existsSync(file)) {
  console.error('Start the demo first (npm run demo): it writes the bot credentials.');
  process.exit(1);
}
const c = JSON.parse(fs.readFileSync(file, 'utf8'));
const gw = createGateway({ api: c.api, botId: c.botId, apiKey: c.apiKey, secret: c.secret });
const direction = process.argv[2] === 'sell' ? 'sell' : 'buy';

const cfg = await gw.get('/config');
if (!cfg.strategy) throw new Error(cfg.note ?? 'The bot has no approved rules.');
const def = cfg.strategy.def;
const { bars } = await gw.get(`/bars?symbol=${def.symbol}&timeframe=${def.timeframe}&count=300`);
const i = bars.length - 1;
const atr = createContext(bars).atr(14)[i];
const mid = bars[i].close;
const long = direction === 'buy';
const risk = 1.5 * atr;
const half = 0.1 * atr;
const signal = {
  direction,
  entryZone: { from: mid - half, to: mid + half },
  stopLoss: long ? mid - risk : mid + risk,
  takeProfits: def.targets.map((t) => (long ? mid + t.r * risk : mid - t.r * risk)),
  met: ['Demo signal fired by hand for the presentation'],
  riskDistance: risk,
  atr,
};
const claim = await gw.post('/signals/claim', {
  barTime: Date.now(),
  signal,
  recentCloses: bars.slice(-60).map((b) => b.close),
});
console.log(`Platform decision: ${claim.allowed ? 'ALLOWED' : `NOT TAKEN (${claim.action})`}`);
if (claim.verdict)
  console.log(
    `  ${claim.verdict.source}: ${claim.verdict.decision}, confidence ${claim.verdict.confidence}. ${claim.verdict.reason}`,
  );
if (claim.note) console.log(`  ${claim.note}`);
if (!claim.allowed) process.exit(0);

const published = await gw.post('/predictions', {
  symbol: def.symbol,
  timeframe: def.timeframe,
  direction,
  entryZone: signal.entryZone,
  stopLoss: signal.stopLoss,
  takeProfits: signal.takeProfits,
  confidence: claim.confidence ?? 50,
  rationale: `${signal.met[0]}. ${claim.rationale ?? ''}`.slice(0, 600),
  validUntil: new Date(Date.now() + 2 * 3_600_000).toISOString(),
});
await gw.post(`/signals/${claim.id}/finish`, {
  action: 'published',
  prediction: published.id,
  note: 'Demo signal, paper mode: no order placed.',
});
console.log(
  `Published prediction ${published.id}. Risk it would take: ${claim.riskPct}% of the account (paper: none placed).`,
);

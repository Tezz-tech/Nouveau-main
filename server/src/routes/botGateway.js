import express, { Router } from 'express';
import { botHeartbeatSchema, botEventSchema, invalidateSchema } from '@nouveau/shared/predictions';
import { idParams } from '@nouveau/shared/trading';
import { getPrices } from '../integrations/prices/index.js';
import { AppError } from '../lib/errors.js';
import { authenticateBot, effectiveControl, recordHeartbeat, logEvent } from '../services/bots.js';
import { publishPrediction, invalidatePrediction } from '../services/predictions.js';

/**
 * The Bot Gateway, `/api/bot/v1`. Mounted before the JSON parser because the signature covers the
 * exact bytes sent. Every request carries X-Bot-Id, X-Bot-Key, X-Timestamp and X-Signature
 * (docs/BOT_CONTRACT.md). Nothing here can place or change a trade: bots trade their own master
 * account directly, and CopyFactory copies it.
 */
export function botGatewayRouter() {
  const r = Router();
  r.use(express.raw({ type: '*/*', limit: '100kb' }));

  r.use(async (req, _res, next) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    req.bot = await authenticateBot({
      botId: req.get('x-bot-id'),
      key: req.get('x-bot-key'),
      timestamp: req.get('x-timestamp'),
      signature: req.get('x-signature'),
      method: req.method,
      path: req.originalUrl.split('?')[0],
      body,
    });
    if (body.length) {
      try {
        req.body = JSON.parse(body.toString('utf8'));
      } catch {
        throw new AppError(400, 'bad_json', 'The body must be JSON.');
      }
    } else req.body = {};
    next();
  });

  const parse = (schema, body) => {
    const out = schema.safeParse(body);
    if (!out.success)
      throw new AppError(422, 'validation_failed', 'The request is not valid.', {
        issues: out.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    return out.data;
  };

  r.post('/heartbeat', async (req, res) => {
    const control = await recordHeartbeat(req.bot, parse(botHeartbeatSchema, req.body));
    res.json({ ok: true, control });
  });

  // The kill switch. Bots must read this before opening any trade.
  r.get('/control', async (req, res) => res.json(await effectiveControl(req.bot)));

  // The platform's own recent price, so a demo bot needs no market feed of its own.
  r.get('/market', async (req, res) => {
    const symbols = String(req.query.symbols ?? '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 10);
    res.json({ prices: await getPrices().latest(symbols) });
  });

  r.post('/events', async (req, res) => {
    const e = parse(botEventSchema, req.body);
    await logEvent(req.bot, e.type, e.payload, { notifyAdmins: e.type === 'error' });
    res.status(201).json({ ok: true });
  });

  r.post('/predictions', async (req, res) => {
    const p = await publishPrediction(req.bot, req.body);
    res.status(201).json({ id: String(p._id), publishedAt: p.publishedAt });
  });

  r.post('/predictions/:id/invalidate', async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { reason } = parse(invalidateSchema, req.body);
    const p = await invalidatePrediction(req.bot, id, reason);
    res.json({ id: String(p._id), status: p.status });
  });

  return r;
}

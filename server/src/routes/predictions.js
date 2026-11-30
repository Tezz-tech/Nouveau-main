import { Router } from 'express';
import { z } from 'zod';
import { watchlistSchema } from '@nouveau/shared/predictions';
import { acceptDisclosureSchema } from '@nouveau/shared/experience-schemas';
import { checkoutSchema } from '@nouveau/shared/payments';
import { idParams } from '@nouveau/shared/trading';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { publicPayment } from '../services/billing.js';
import { acceptDisclosure } from '../services/me.js';
import {
  gate,
  listForUser,
  getForUser,
  chartFor,
  trackRecord,
  history,
  getWatchlist,
  saveWatchlist,
  pricesFor,
  planStatus,
  startPlanCheckout,
} from '../services/predictions.js';
import { currentVersions } from '../services/disclosures.js';

const listQuery = z.object({
  symbol: z.string().max(15).optional(),
  timeframe: z.enum(['M15', 'H1', 'H4', 'D1']).optional(),
  bot: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
  status: z.string().max(20).optional(),
  minConfidence: z.coerce.number().int().min(0).max(100).optional(),
  open: z.enum(['true', 'false']).optional(),
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/**
 * Predictions for signed-in Pro users. Every route starts with `gate`: anyone who is not in Pro
 * mode, or where the feature is off, gets a plain 404. The disclaimer must be accepted first.
 * @param {{sensitive: import('express').RequestHandler}} limiters
 */
export function predictionsRouter(limiters) {
  const r = Router();
  r.use(authenticate);
  const withGate = (opts) => async (req, _res, next) => {
    req.pred = await gate(req.user.id, opts);
    next();
  };
  const open = withGate();

  // What the screen needs before it can show anything (works before the disclaimer is accepted).
  r.get('/status', withGate({ needDisclaimer: false }), async (req, res) => {
    const { user, settings } = req.pred;
    const versions = await currentVersions();
    res.json({
      disclaimer: {
        current: versions.predictions,
        accepted: user.acceptances?.find((a) => a.doc === 'predictions')?.version ?? null,
      },
      plan: await planStatus(user, settings),
      symbols: settings.predictionsSymbols,
      timeframes: settings.predictionsTimeframes,
    });
  });
  r.post(
    '/disclaimer',
    withGate({ needDisclaimer: false }),
    validate({ body: acceptDisclosureSchema }),
    async (req, res) => {
      if (req.body.doc !== 'predictions')
        return res
          .status(422)
          .json({ error: { code: 'validation_failed', message: 'Wrong document.' } });
      await acceptDisclosure(req.user.id, req.body, req);
      res.json({ ok: true });
    },
  );

  r.post(
    '/plan/checkout',
    limiters.sensitive,
    requireVerifiedEmail,
    withGate(),
    validate({ body: checkoutSchema.omit({ subscriptionId: true }) }),
    async (req, res) => {
      const payment = await startPlanCheckout(req.pred.user, req.body, req);
      res.status(201).json({ payment: await publicPayment(payment) });
    },
  );

  r.get('/', open, validate({ query: listQuery }), async (req, res) =>
    res.json(await listForUser(req.pred, req.valid.query)),
  );
  r.get('/track-record', open, async (_req, res) => res.json(await trackRecord()));
  r.get('/history', open, validate({ query: listQuery }), async (req, res) =>
    res.json({
      items: await history({ before: req.valid.query.before, limit: req.valid.query.limit }),
    }),
  );
  r.get('/watchlist', open, async (req, res) => res.json(await getWatchlist(req.user.id)));
  r.put('/watchlist', open, validate({ body: watchlistSchema }), async (req, res) =>
    res.json(await saveWatchlist(req.user.id, req.body, req.pred.settings)),
  );
  r.get(
    '/prices',
    open,
    validate({ query: z.object({ symbols: z.string().max(200) }) }),
    async (req, res) =>
      res.json({
        prices: await pricesFor(
          req.valid.query.symbols.split(',').map((s) => s.trim().toUpperCase()),
          req.pred.settings,
        ),
      }),
  );
  r.get('/:id', open, validate({ params: idParams }), async (req, res) =>
    res.json({ prediction: await getForUser(req.pred, req.valid.params.id) }),
  );
  r.get('/:id/chart', open, validate({ params: idParams }), async (req, res) =>
    res.json(await chartFor(req.pred, req.valid.params.id)),
  );
  return r;
}

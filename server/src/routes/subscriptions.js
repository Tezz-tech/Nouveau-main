import { Router } from 'express';
import { createSubscriptionSchema, riskSchema, idParams } from '@nouveau/shared/trading';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Subscription } from '../models/Subscription.js';
import {
  createSubscription,
  activateSubscription,
  pauseOwned,
  resumeSubscription,
  cancelOwned,
  updateRisk,
  publicSubscription,
} from '../services/subscriptions.js';

export function subscriptionsRouter() {
  const r = Router();
  r.use(authenticate);
  const owner = (req) => ({ _id: req.user.id });

  r.get('/', async (req, res) => {
    const subs = await Subscription.find({ user: req.user.id }).sort({ createdAt: -1 });
    res.json({ subscriptions: subs.map(publicSubscription) });
  });

  r.post(
    '/',
    requireVerifiedEmail,
    validate({ body: createSubscriptionSchema }),
    async (req, res) => {
      res.status(201).json({
        subscription: publicSubscription(await createSubscription(owner(req), req.body, req)),
      });
    },
  );

  r.patch('/:id/risk', validate({ params: idParams, body: riskSchema }), async (req, res) => {
    res.json({
      subscription: publicSubscription(
        await updateRisk(owner(req), req.valid.params.id, req.body, req),
      ),
    });
  });

  r.post('/:id/pause', validate({ params: idParams }), async (req, res) => {
    res.json({
      subscription: publicSubscription(await pauseOwned(owner(req), req.valid.params.id, req)),
    });
  });
  r.post('/:id/resume', validate({ params: idParams }), async (req, res) => {
    res.json({
      subscription: publicSubscription(
        await resumeSubscription(owner(req), req.valid.params.id, req),
      ),
    });
  });
  r.post('/:id/cancel', validate({ params: idParams }), async (req, res) => {
    res.json({
      subscription: publicSubscription(await cancelOwned(owner(req), req.valid.params.id, req)),
    });
  });

  // TEMPORARY, until payments arrive in Phase 4: lets a developer start copying without paying.
  // Exists only outside production and only while the payment providers are mocked.
  if (env.NODE_ENV !== 'production' && env.PAYSTACK_MODE === 'mock') {
    r.post('/:id/dev-activate', validate({ params: idParams }), async (req, res) => {
      const sub = await Subscription.findOne({ _id: req.valid.params.id, user: req.user.id });
      if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
      res.json({
        subscription: publicSubscription(
          await activateSubscription(sub._id, { actor: req.user.id, req }),
        ),
      });
    });
  }

  return r;
}

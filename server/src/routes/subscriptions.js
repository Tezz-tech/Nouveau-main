import { Router } from 'express';
import { createSubscriptionSchema, riskSchema, idParams } from '@nouveau/shared/trading';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Subscription } from '../models/Subscription.js';
import { autoRenewSchema } from '@nouveau/shared/payments';
import {
  createSubscription,
  pauseOwned,
  resumeSubscription,
  cancelOwned,
  updateRisk,
  setAutoRenew,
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

  r.post(
    '/:id/auto-renew',
    validate({ params: idParams, body: autoRenewSchema }),
    async (req, res) => {
      res.json({
        subscription: publicSubscription(
          await setAutoRenew(owner(req), req.valid.params.id, req.body.enabled, req),
        ),
      });
    },
  );

  return r;
}

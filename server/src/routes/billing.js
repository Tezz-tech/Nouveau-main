import { Router } from 'express';
import { checkoutSchema, mockOutcomeSchema } from '@nouveau/shared/payments';
import { idParams } from '@nouveau/shared/trading';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Payment } from '../models/Payment.js';
import { User } from '../models/User.js';
import { getMockPayments } from '../integrations/payments/index.js';
import {
  startCheckout,
  startConnectionCheckout,
  connectionFee,
  verifyPayment,
  publicPayment,
  listMethods,
  removeMethod,
  setDefaultMethod,
  paySavedNow,
  handleWebhook,
} from '../services/billing.js';
import { getSettings } from '../services/settings.js';

/** @param {{sensitive: import('express').RequestHandler}} limiters */
export function billingRouter(limiters) {
  const r = Router();
  r.use(authenticate);
  const owner = (req) => ({ _id: req.user.id });

  // Everything the billing page needs in one call.
  r.get('/summary', async (req, res) => {
    const [payments, methods, settings] = await Promise.all([
      Payment.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(30),
      listMethods(req.user.id),
      getSettings(),
    ]);
    res.json({
      payments: await Promise.all(payments.map(publicPayment)),
      methods,
      usdNgnRate: settings.usdNgnRate,
      payCurrencies: env.payCurrencies,
      mock: env.PAYSTACK_MODE === 'mock' || env.NOWPAYMENTS_MODE === 'mock',
    });
  });

  r.post(
    '/checkout',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ body: checkoutSchema }),
    async (req, res) => {
      const user = await User.findById(req.user.id).select('email');
      const payment = await startCheckout(user, req.body, req);
      res.status(201).json({ payment: await publicPayment(payment) });
    },
  );

  r.get('/connection-fee', async (req, res) => res.json(await connectionFee(req.user.id)));
  r.post('/connection-fee', limiters.sensitive, requireVerifiedEmail, async (req, res) => {
    const user = await User.findById(req.user.id).select('email');
    const payment = await startConnectionCheckout(user, req);
    res.status(201).json({ payment: await publicPayment(payment) });
  });

  r.get('/payments/:id', validate({ params: idParams }), async (req, res) => {
    const p = await Payment.findOne({ _id: req.valid.params.id, user: req.user.id });
    if (!p) throw new AppError(404, 'not_found', 'Payment not found.');
    res.json({ payment: await publicPayment(p) });
  });

  // The checkout page calls this when the customer returns, and while it waits. It asks the provider.
  r.post(
    '/payments/:id/verify',
    limiters.sensitive,
    validate({ params: idParams }),
    async (req, res) => {
      res.json({
        payment: await publicPayment(await verifyPayment(owner(req), req.valid.params.id)),
      });
    },
  );

  r.post(
    '/subscriptions/:id/pay-saved',
    limiters.sensitive,
    validate({ params: idParams }),
    async (req, res) => {
      res.json({
        payment: await publicPayment(await paySavedNow(owner(req), req.valid.params.id)),
      });
    },
  );

  r.delete('/methods/:id', validate({ params: idParams }), async (req, res) => {
    await removeMethod(owner(req), req.valid.params.id, req);
    res.status(204).end();
  });
  r.post('/methods/:id/default', validate({ params: idParams }), async (req, res) => {
    await setDefaultMethod(owner(req), req.valid.params.id, req);
    res.json({ methods: await listMethods(req.user.id) });
  });

  // Stands in for the provider's checkout page. It builds the signed webhook the provider would
  // send and delivers it through the same handler as the real route. Off in production unless a
  // provider is deliberately in mock mode (a demo site); each payment is still checked against its
  // own provider's mode below, so a live provider's payments can never be completed this way.
  if (
    env.NODE_ENV !== 'production' ||
    env.PAYSTACK_MODE === 'mock' ||
    env.NOWPAYMENTS_MODE === 'mock'
  ) {
    r.post(
      '/mock/:id/complete',
      validate({ params: idParams, body: mockOutcomeSchema }),
      async (req, res) => {
        const p = await Payment.findOne({ _id: req.valid.params.id, user: req.user.id });
        if (!p) throw new AppError(404, 'not_found', 'Payment not found.');
        const mode = p.provider === 'paystack' ? env.PAYSTACK_MODE : env.NOWPAYMENTS_MODE;
        if (mode !== 'mock') throw new AppError(404, 'not_found', 'Not available.');
        const hook = getMockPayments().simulate(p, req.body.outcome);
        await handleWebhook(hook.provider, hook.body, hook.headers);
        res.json({ payment: await publicPayment(await Payment.findById(p._id)) });
      },
    );
  }
  return r;
}

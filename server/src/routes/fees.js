import { Router } from 'express';
import { feeCheckoutSchema } from '@nouveau/shared/payments';
import { idParams } from '@nouveau/shared/trading';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/User.js';
import { publicPayment } from '../services/billing.js';
import {
  listStatements,
  getStatement,
  startFeeCheckout,
  payStatementSaved,
} from '../services/fees.js';

/** A customer's performance-fee statements, with the full breakdown, and ways to pay them. */
/** @param {{sensitive: import('express').RequestHandler}} limiters */
export function feesRouter(limiters) {
  const r = Router();
  r.use(authenticate);

  r.get('/', async (req, res) => res.json({ statements: await listStatements(req.user.id) }));

  r.get('/:id', validate({ params: idParams }), async (req, res) => {
    res.json({ statement: await getStatement(req.user.id, req.valid.params.id) });
  });

  r.post(
    '/:id/checkout',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ params: idParams, body: feeCheckoutSchema }),
    async (req, res) => {
      const user = await User.findById(req.user.id).select('email');
      const payment = await startFeeCheckout(
        user,
        { statementId: req.valid.params.id, ...req.body },
        req,
      );
      res.status(201).json({ payment: await publicPayment(payment) });
    },
  );

  r.post('/:id/pay-saved', limiters.sensitive, validate({ params: idParams }), async (req, res) => {
    await payStatementSaved({ _id: req.user.id }, req.valid.params.id);
    res.json({ statement: await getStatement(req.user.id, req.valid.params.id) });
  });
  return r;
}

import { Router } from 'express';
import { z } from 'zod';
import { linkAccountSchema, reconnectSchema, idParams } from '@nouveau/shared/trading';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { EquitySnapshot } from '../models/EquitySnapshot.js';
import {
  startLinking,
  reconnectAccount,
  disconnectAccount,
  getOwnedAccount,
  publicAccount,
} from '../services/accounts.js';
import { publicTrade } from '../services/sync.js';
import { connectionFee } from '../services/billing.js';
import { AppError } from '../lib/errors.js';

const tradesQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    before: z.coerce.date().optional(),
    beforeId: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .optional(),
  })
  .superRefine((query, ctx) => {
    if (Boolean(query.before) !== Boolean(query.beforeId))
      ctx.addIssue({ code: 'custom', message: 'Both cursor fields are required together.' });
  });
const equityQuery = z.object({ range: z.enum(['7d', '30d', '90d', 'all']).default('30d') });

/** @param {{sensitive: import('express').RequestHandler}} limiters */
export function accountsRouter(limiters) {
  const r = Router();
  r.use(authenticate);
  const owner = (req) => ({ _id: req.user.id });

  r.get('/', async (req, res) => {
    const accounts = await TradingAccount.find({
      user: req.user.id,
      deletedAt: { $exists: false },
    }).sort({ createdAt: -1 });
    res.json({ accounts: accounts.map(publicAccount) });
  });

  r.post(
    '/',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ body: linkAccountSchema }),
    async (req, res) => {
      const fee = await connectionFee(req.user.id);
      if (fee.due)
        throw new AppError(
          402,
          'connection_fee_required',
          'Pay the one-time connection fee before connecting an account.',
          { usdCents: fee.usdCents },
        );
      const { account, jobId } = await startLinking(owner(req), req.body, req);
      res.status(202).json({ account: publicAccount(account), jobId });
    },
  );

  r.get('/:id', validate({ params: idParams }), async (req, res) => {
    res.json({ account: publicAccount(await getOwnedAccount(owner(req), req.valid.params.id)) });
  });

  r.post(
    '/:id/reconnect',
    limiters.sensitive,
    validate({ params: idParams, body: reconnectSchema }),
    async (req, res) => {
      const { account, jobId } = await reconnectAccount(
        owner(req),
        req.valid.params.id,
        req.body.password,
        req,
      );
      res.status(202).json({ account: publicAccount(account), jobId });
    },
  );

  r.delete('/:id', validate({ params: idParams }), async (req, res) => {
    res.json(await disconnectAccount(owner(req), req.valid.params.id, req));
  });

  r.get('/:id/trades', validate({ params: idParams, query: tradesQuery }), async (req, res) => {
    const account = await getOwnedAccount(owner(req), req.valid.params.id);
    const { limit, before, beforeId } = req.valid.query;
    const trades = await CopiedTrade.find({
      tradingAccount: account._id,
      ...(before
        ? {
            $or: [{ openTime: { $lt: before } }, { openTime: before, _id: { $lt: beforeId } }],
          }
        : {}),
    })
      .sort({ openTime: -1, _id: -1 })
      .limit(limit + 1);
    const page = trades.slice(0, limit);
    res.json({
      trades: page.map(publicTrade),
      next:
        trades.length > limit
          ? { openTime: page.at(-1).openTime, id: String(page.at(-1)._id) }
          : null,
    });
  });

  r.get('/:id/equity', validate({ params: idParams, query: equityQuery }), async (req, res) => {
    const account = await getOwnedAccount(owner(req), req.valid.params.id);
    const days = { '7d': 7, '30d': 30, '90d': 90, all: null }[req.valid.query.range];
    const snapshots = await EquitySnapshot.find({
      tradingAccount: account._id,
      granularity: days && days <= 7 ? 'hour' : 'day',
      ...(days ? { at: { $gte: new Date(Date.now() - days * 86_400_000) } } : {}),
    }).sort({ at: 1 });
    res.json({
      currency: account.currency,
      points: snapshots.map((s) => ({ t: s.at, balance: s.balance, equity: s.equity })),
    });
  });

  return r;
}

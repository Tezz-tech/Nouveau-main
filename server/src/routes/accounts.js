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
import { ctraderStatus, ctraderAccounts, linkCtrader } from '../services/ctraderLink.js';

const ctraderCode = z.object({ code: z.string().min(4).max(2000) }).strict();
const ctraderChoice = z
  .object({ ticket: z.string().min(10).max(20_000), ctid: z.string().regex(/^\d{1,20}$/) })
  .strict();

const tradesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.coerce.date().optional(),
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
      const { account, jobId } = await startLinking(owner(req), req.body, req);
      res.status(202).json({ account: publicAccount(account), jobId });
    },
  );

  r.get('/ctrader', (_req, res) => res.json(ctraderStatus()));
  r.post(
    '/ctrader/accounts',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ body: ctraderCode }),
    async (req, res) => {
      res.json(await ctraderAccounts(owner(req), req.body.code));
    },
  );
  r.post(
    '/ctrader/link',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ body: ctraderChoice }),
    async (req, res) => {
      const account = await linkCtrader(owner(req), req.body, req);
      res.status(201).json({ account: publicAccount(account) });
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
    const { limit, before } = req.valid.query;
    const trades = await CopiedTrade.find({
      tradingAccount: account._id,
      ...(before ? { openTime: { $lt: before } } : {}),
    })
      .sort({ openTime: -1 })
      .limit(limit);
    res.json({ trades: trades.map(publicTrade) });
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

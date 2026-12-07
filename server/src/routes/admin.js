import { Router } from 'express';
import {
  createMasterSchema,
  createStrategySchema,
  updateStrategySchema,
  strategyStatusSchema,
  idParams,
} from '@nouveau/shared/trading';
import { requireAdmin, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Strategy } from '../models/Strategy.js';
import {
  createMaster,
  createStrategy,
  updateStrategy,
  setStrategyStatus,
} from '../services/strategies.js';
import { metaApiStats, recalcStrategyStats } from '../services/sync.js';
import { AppError } from '../lib/errors.js';
import { settingsPatchSchema, feeWaiveSchema, feeAdjustSchema } from '@nouveau/shared/payments';
import { Payment } from '../models/Payment.js';
import { getSettings, updateSettings } from '../services/settings.js';
import {
  adminListStatements,
  adminGetStatement,
  waiveStatement,
  adjustStatement,
  runFeeSweep,
} from '../services/fees.js';
import { publicPayment } from '../services/billing.js';
import { getProvider } from '../integrations/payments/index.js';
import { applyResult } from '../services/billing.js';
import { adminOpsRoutes } from './adminOps.js';
import { adminStudioRoutes } from './adminStudio.js';
import { adminAgentRoutes } from './adminAgent.js';

const maskMaster = (m) => ({
  id: String(m._id),
  label: m.label,
  platform: m.platform,
  broker: m.broker,
  server: m.server,
  connectionState: m.connectionState,
  strategy: m.strategy ? String(m.strategy) : undefined,
});

/** Admin route tree. Every route needs the admin role, 2FA on the account and a 2FA-verified session. */
export function adminRouter() {
  const r = Router();
  r.use(requireAdmin);
  const actor = (req) => req.user.id;

  r.get('/ping', (req, res) => res.json({ ok: true, role: req.user.role }));
  r.get('/super-ping', requireRole('super_admin'), (req, res) => res.json({ ok: true }));

  // ----- Settings and payments -----
  r.get('/settings', async (_req, res) => res.json({ settings: await getSettings() }));
  r.patch(
    '/settings',
    requireRole('super_admin'),
    validate({ body: settingsPatchSchema }),
    async (req, res) => {
      res.json({ settings: await updateSettings(actor(req), req.body, req) });
    },
  );
  r.get('/payments', async (req, res) => {
    const filter = {};
    for (const k of ['status', 'provider', 'kind'])
      if (typeof req.query[k] === 'string') filter[k] = req.query[k];
    const rows = await Payment.find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(req.query.limit) || 50, 200));
    res.json({ payments: await Promise.all(rows.map(publicPayment)) });
  });
  // Ask the provider again about a stuck payment.
  r.post('/payments/:id/recheck', validate({ params: idParams }), async (req, res) => {
    const p = await Payment.findById(req.valid.params.id);
    if (!p) throw new AppError(404, 'not_found', 'Payment not found.');
    await applyResult(p._id, await getProvider(p.provider).verify(p), 'system');
    res.json({ payment: await publicPayment(await Payment.findById(p._id)) });
  });

  // ----- Performance fees -----
  r.get('/fees', async (req, res) => {
    res.json({
      statements: await adminListStatements({
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: Number(req.query.limit) || 100,
      }),
    });
  });
  r.get('/fees/:id', validate({ params: idParams }), async (req, res) => {
    res.json({ statement: await adminGetStatement(req.valid.params.id) });
  });
  r.post(
    '/fees/:id/waive',
    validate({ params: idParams, body: feeWaiveSchema }),
    async (req, res) => {
      await waiveStatement({ _id: actor(req) }, req.valid.params.id, req.body.reason, req);
      res.json({ statement: await adminGetStatement(req.valid.params.id) });
    },
  );
  r.post(
    '/fees/:id/adjust',
    validate({ params: idParams, body: feeAdjustSchema }),
    async (req, res) => {
      await adjustStatement(
        { _id: actor(req) },
        req.valid.params.id,
        req.body.amount,
        req.body.reason,
        req,
      );
      res.json({ statement: await adminGetStatement(req.valid.params.id) });
    },
  );
  // Run the fee sweep now instead of waiting for the schedule.
  r.post('/fees/run', requireRole('super_admin'), async (_req, res) => {
    res.json({ summary: await runFeeSweep() });
  });

  // ----- MetaApi -----
  r.get('/metaapi/stats', async (_req, res) => res.json(await metaApiStats()));

  // ----- Master accounts -----
  r.get('/master-accounts', async (_req, res) =>
    res.json({ masters: (await MasterAccount.find().sort({ createdAt: -1 })).map(maskMaster) }),
  );
  r.post('/master-accounts', validate({ body: createMasterSchema }), async (req, res) => {
    res.status(201).json({ master: maskMaster(await createMaster(actor(req), req.body, req)) });
  });

  // ----- Strategies -----
  r.get('/strategies', async (_req, res) =>
    res.json({ strategies: await Strategy.find().sort({ createdAt: -1 }) }),
  );
  r.post('/strategies', validate({ body: createStrategySchema }), async (req, res) => {
    res.status(201).json({ strategy: await createStrategy(actor(req), req.body, req) });
  });
  r.patch(
    '/strategies/:id',
    validate({ params: idParams, body: updateStrategySchema }),
    async (req, res) => {
      res.json({ strategy: await updateStrategy(actor(req), req.valid.params.id, req.body, req) });
    },
  );
  r.post(
    '/strategies/:id/status',
    validate({ params: idParams, body: strategyStatusSchema }),
    async (req, res) => {
      res.json(await setStrategyStatus(actor(req), req.valid.params.id, req.body.status, req));
    },
  );
  r.post('/strategies/:id/recalc-stats', validate({ params: idParams }), async (req, res) => {
    const strategy = await Strategy.findById(req.valid.params.id);
    if (!strategy) throw new AppError(404, 'not_found', 'Strategy not found.');
    res.json(await recalcStrategyStats(strategy));
  });

  adminOpsRoutes(r);
  adminStudioRoutes(r);
  adminAgentRoutes(r);

  return r;
}

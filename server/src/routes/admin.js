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

  return r;
}

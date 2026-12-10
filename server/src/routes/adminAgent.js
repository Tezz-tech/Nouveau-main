import { z } from 'zod';
import { idParams } from '@nouveau/shared/trading';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  AGENT_SYMBOLS,
  agentState,
  closeAgentTrade,
  planAgentDay,
  publishAgentStrategy,
  connectAgent,
  disconnectAgent,
  runAgent,
  setAgentAuto,
} from '../services/agent.js';
import { calendar } from '../services/calendar.js';

const connectSchema = z
  .object({
    platform: z.enum(['mt4', 'mt5']),
    server: z.string().trim().min(2).max(80),
    login: z
      .string()
      .trim()
      .regex(/^\d{4,20}$/, 'The login is the account number.'),
    password: z.string().min(4).max(64),
  })
  .strict();
const runSchema = z
  .object({ symbol: z.enum(AGENT_SYMBOLS), mustTrade: z.boolean().default(false) })
  .strict();
const autoSchema = z
  .object({ auto: z.boolean(), symbol: z.enum(AGENT_SYMBOLS).optional() })
  .strict();

/** The AI agent and the economic calendar (mounted on the admin router, which checks the admin). */
export function adminAgentRoutes(r) {
  const actor = (req) => req.user.id;
  r.get('/calendar', async (req, res) => res.json(await calendar()));
  r.post('/calendar/refresh', async (_req, res) => res.json(await calendar({ refresh: true })));

  r.get('/agent', async (_req, res) => res.json(await agentState()));
  r.post(
    '/agent/connect',
    requireRole('super_admin'),
    validate({ body: connectSchema }),
    async (req, res) => res.json(await connectAgent(actor(req), req.body, req)),
  );
  r.post('/agent/publish', requireRole('super_admin'), async (req, res) =>
    res.json(await publishAgentStrategy(actor(req), req)),
  );
  r.post('/agent/disconnect', requireRole('super_admin'), async (req, res) =>
    res.json(await disconnectAgent(actor(req), req)),
  );
  r.post('/agent/auto', validate({ body: autoSchema }), async (req, res) =>
    res.json(await setAgentAuto(actor(req), req.body, req)),
  );
  r.post('/agent/plan', async (req, res) =>
    res.json({ plan: await planAgentDay(actor(req), req) }),
  );
  r.post('/agent/run', validate({ body: runSchema }), async (req, res) =>
    res.json({ decision: await runAgent(actor(req), req.body, req) }),
  );
  r.post('/agent/trades/:id/close', validate({ params: idParams }), async (req, res) =>
    res.json(await closeAgentTrade(actor(req), req.valid.params.id, req)),
  );
}

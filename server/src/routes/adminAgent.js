import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { idParams } from '@nouveau/shared/trading';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ALL_AGENT_SYMBOLS, TIER_KEYS } from '../services/agentRisk.js';
import {
  agentState,
  agentSymbols,
  manageAgent,
  scanAgent,
  closeAgentTrade,
  planAgentDay,
  publishAgentStrategy,
  connectAgent,
  disconnectAgent,
  runAgent,
  searchAgent,
  setAgentAuto,
} from '../services/agent.js';
import { calendar } from '../services/calendar.js';

const tierField = z.enum(TIER_KEYS).default('standard');
const tierBody = z.object({ tier: tierField }).strict();
const tierOf = (req) => (TIER_KEYS.includes(req.query.tier) ? req.query.tier : 'standard');
const connectSchema = z
  .object({
    platform: z.enum(['mt4', 'mt5']),
    server: z.string().trim().min(2).max(80),
    login: z
      .string()
      .trim()
      .regex(/^\d{4,20}$/, 'The login is the account number.'),
    password: z.string().min(4).max(64),
    tier: tierField,
  })
  .strict();
const runSchema = z
  .object({
    symbol: z
      .string()
      .regex(/^[A-Z0-9._#-]{2,20}$/)
      .optional(),
    /** What the admin typed, instead of picking a market. */
    query: z.string().trim().min(2).max(200).optional(),
    mustTrade: z.boolean().default(false),
    tier: tierField,
  })
  .strict()
  .refine((b) => b.symbol || b.query, { message: 'Say what to search for.' });
const scanSchema = z.object({ mustTrade: z.boolean().default(false), tier: tierField }).strict();
const autoSchema = z
  .object({ auto: z.boolean(), symbol: z.enum(ALL_AGENT_SYMBOLS).optional(), tier: tierField })
  .strict();

/** The AI agent and the economic calendar (mounted on the admin router, which checks the admin). */
export function adminAgentRoutes(r) {
  const actor = (req) => req.user.id;
  r.get('/calendar', async (req, res) => res.json(await calendar()));
  r.post('/calendar/refresh', async (_req, res) => res.json(await calendar({ refresh: true })));

  r.get('/agent', async (req, res) => res.json(await agentState(tierOf(req))));
  r.get('/agent/symbols', async (req, res) =>
    res.json({ symbols: await agentSymbols(tierOf(req)) }),
  );
  // Which MetaApi key is this server using? A short one-way fingerprint, safe to show: lets an admin
  // check the key set on the host is the one they meant, without the key itself ever being shown.
  r.get('/agent/key', requireRole('super_admin'), (_req, res) =>
    res.json({
      mode: env.METAAPI_MODE,
      fingerprint: env.METAAPI_TOKEN
        ? createHash('sha256').update(env.METAAPI_TOKEN).digest('hex').slice(0, 8)
        : null,
      length: env.METAAPI_TOKEN?.length ?? 0,
    }),
  );
  r.post(
    '/agent/connect',
    requireRole('super_admin'),
    validate({ body: connectSchema }),
    async (req, res) => res.json(await connectAgent(actor(req), req.body, req)),
  );
  r.post('/agent/publish', requireRole('super_admin'), async (req, res) =>
    res.json(await publishAgentStrategy(actor(req), req, tierOf(req))),
  );
  r.post('/agent/disconnect', requireRole('super_admin'), async (req, res) =>
    res.json(await disconnectAgent(actor(req), req, tierOf(req))),
  );
  r.post('/agent/auto', validate({ body: autoSchema }), async (req, res) =>
    res.json(await setAgentAuto(actor(req), req.body, req)),
  );
  r.post('/agent/plan', async (req, res) =>
    res.json({ plan: await planAgentDay(actor(req), req, tierOf(req)) }),
  );
  r.post('/agent/run', validate({ body: runSchema }), async (req, res) =>
    res.json(
      req.body.query
        ? await searchAgent(actor(req), req.body, req)
        : { decision: await runAgent(actor(req), req.body, req) },
    ),
  );
  r.post('/agent/scan', validate({ body: scanSchema }), async (req, res) =>
    res.json({ scan: await scanAgent(actor(req), req.body, req) }),
  );
  r.post('/agent/manage', validate({ body: tierBody }), async (req, res) =>
    res.json({ managed: await manageAgent(actor(req), req.body, req) }),
  );
  r.post('/agent/trades/:id/close', validate({ params: idParams }), async (req, res) =>
    res.json(await closeAgentTrade(actor(req), req.valid.params.id, req)),
  );
}

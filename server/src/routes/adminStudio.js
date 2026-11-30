import { z } from 'zod';
import { idParams } from '@nouveau/shared/trading';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AppError } from '../lib/errors.js';
import { publicBot } from '../services/bots.js';
import { getSettings } from '../services/settings.js';
import { STRATEGY_TIMEFRAMES, defaultStrategy, CONDITION_TYPES } from '@nouveau/shared/strategy';
import { critiqueBacktest, draftStrategyFromText, AiUnavailable } from '../services/ai.js';
import {
  aiUsage,
  approveDef,
  assignDef,
  backtestDef,
  createDef,
  createEvent,
  deleteEvent,
  getDef,
  listDefs,
  listEvents,
  listSignals,
  publicDef,
  retireDef,
  setBotMode,
  updateDef,
  validateDef,
} from '../services/botEngine.js';

const defBody = z.object({ def: z.unknown() }).strict();
const draftBody = z
  .object({
    description: z.string().trim().min(20).max(2000),
    symbol: z.string().trim().toUpperCase().max(15).optional(),
    timeframe: z.enum(STRATEGY_TIMEFRAMES).optional(),
  })
  .strict();
const backtestBody = z
  .object({
    bars: z.number().int().min(200).max(3000).optional(),
    costPips: z.number().min(0).max(1000).optional(),
  })
  .strict();
const assignBody = z
  .object({
    strategyDefId: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .nullable(),
  })
  .strict();
const modeBody = z
  .object({ mode: z.enum(['paper', 'demo', 'live']), confirm: z.string().max(80).optional() })
  .strict();
const eventBody = z
  .object({
    title: z.string().trim().min(3).max(120),
    at: z.coerce.date(),
    affects: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{3,15}$/),
      )
      .max(10)
      .default([]),
    impact: z.enum(['medium', 'high']).default('high'),
  })
  .strict();

/** Strategy Studio: write, test, approve and run the rules a bot trades. Mounted under /api/admin. */
export function adminStudioRoutes(r) {
  const actor = (req) => req.user.id;
  const aiGuard = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
      throw err;
    }
  };

  r.get('/studio/meta', async (_req, res) => {
    const s = await getSettings();
    res.json({
      symbols: s.predictionsSymbols,
      timeframes: STRATEGY_TIMEFRAMES.filter((t) => s.predictionsTimeframes.includes(t)),
      maxRiskPct: s.botMaxRiskPct,
      conditions: CONDITION_TYPES,
      template: defaultStrategy(),
    });
  });

  r.get('/studio/defs', async (_req, res) => res.json({ defs: await listDefs() }));
  r.get('/studio/defs/:id', validate({ params: idParams }), async (req, res) =>
    res.json({ def: publicDef(await getDef(req.valid.params.id)) }),
  );
  r.post('/studio/validate', validate({ body: defBody }), async (req, res) => {
    const out = await validateDef(req.body.def);
    res.json({ ok: out.ok, problems: out.problems });
  });
  r.post('/studio/defs', validate({ body: defBody }), async (req, res) => {
    const d = await createDef(actor(req), req.body.def, {}, req);
    res.status(201).json({ def: publicDef(d) });
  });
  r.put('/studio/defs/:id', validate({ params: idParams, body: defBody }), async (req, res) => {
    res.json({
      def: publicDef(await updateDef(actor(req), req.valid.params.id, req.body.def, req)),
    });
  });
  r.delete(
    '/studio/defs/:id',
    requireRole('super_admin'),
    validate({ params: idParams }),
    async (req, res) => {
      await retireDef(actor(req), req.valid.params.id, req);
      res.json({ ok: true });
    },
  );
  r.post(
    '/studio/defs/:id/backtest',
    validate({ params: idParams, body: backtestBody }),
    async (req, res) => {
      const { result, def } = await backtestDef(actor(req), req.valid.params.id, req.body, req);
      res.json({ result, def: publicDef(def) });
    },
  );
  r.post(
    '/studio/defs/:id/approve',
    requireRole('super_admin'),
    validate({ params: idParams }),
    async (req, res) => {
      res.json({ def: publicDef(await approveDef(actor(req), req.valid.params.id, req)) });
    },
  );

  // ----- AI helpers: drafts and advice only. Nothing here changes what a bot runs. -----
  r.post(
    '/studio/ai/draft',
    validate({ body: draftBody }),
    aiGuard(async (req, res) => {
      const s = await getSettings();
      const out = await draftStrategyFromText({
        user: actor(req),
        ...req.body,
        limits: {
          symbols: s.predictionsSymbols,
          timeframes: STRATEGY_TIMEFRAMES,
          maxRiskPct: s.botMaxRiskPct,
        },
      });
      res.json({
        ...out,
        notice: 'This is a draft. Read every rule, then save and test it yourself.',
      });
    }),
  );
  r.post(
    '/studio/defs/:id/ai/critique',
    validate({ params: idParams }),
    aiGuard(async (req, res) => {
      const d = await getDef(req.valid.params.id);
      if (!d.backtest?.summary) throw new AppError(409, 'needs_backtest', 'Run a backtest first.');
      res.json(
        await critiqueBacktest({ user: actor(req), def: d.def, result: d.backtest.summary }),
      );
    }),
  );
  r.get('/studio/ai/usage', async (_req, res) => res.json(await aiUsage()));

  // ----- running it on a bot -----
  r.post(
    '/bots/:id/rules',
    requireRole('super_admin'),
    validate({ params: idParams, body: assignBody }),
    async (req, res) => {
      const bot = await assignDef(actor(req), req.valid.params.id, req.body.strategyDefId, req);
      res.json({ bot: publicBot(bot) });
    },
  );
  r.post(
    '/bots/:id/mode',
    requireRole('super_admin'),
    validate({ params: idParams, body: modeBody }),
    async (req, res) => {
      const bot = await setBotMode(actor(req), req.valid.params.id, req.body, req);
      res.json({ bot: publicBot(bot) });
    },
  );
  r.get('/studio/signals', async (req, res) => {
    const bot = /^[a-f0-9]{24}$/i.test(String(req.query.bot ?? ''))
      ? String(req.query.bot)
      : undefined;
    res.json({ signals: await listSignals({ bot }) });
  });

  // ----- news the bots stand aside for -----
  r.get('/studio/events', async (_req, res) => res.json({ events: await listEvents() }));
  r.post('/studio/events', validate({ body: eventBody }), async (req, res) =>
    res.status(201).json({ event: await createEvent(actor(req), req.body, req) }),
  );
  r.delete('/studio/events/:id', validate({ params: idParams }), async (req, res) => {
    await deleteEvent(actor(req), req.valid.params.id, req);
    res.json({ ok: true });
  });
}

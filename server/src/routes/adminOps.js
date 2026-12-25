import {
  createBotSchema,
  killSwitchSchema,
  overridePredictionSchema,
} from '@nouveau/shared/predictions';
import {
  auditQuerySchema,
  broadcastSchema,
  contentSchema,
  kycReviewSchema,
  LEGAL_DOCS,
  publishDisclosureSchema,
  suspendSchema,
  usersQuerySchema,
} from '@nouveau/shared/admin';
import { idParams } from '@nouveau/shared/trading';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AppError } from '../lib/errors.js';
import { Bot, BotEvent } from '../models/Bot.js';
import { Prediction } from '../models/Prediction.js';
import {
  createBot,
  rotateCredentials,
  publicBot,
  setStrategyMode,
  setGlobalMode,
  getGlobalKill,
} from '../services/bots.js';
import { botAccuracy, overridePrediction, viewOf, trackRecord } from '../services/predictions.js';
import { listKyc, openKyc, reviewKyc } from '../services/kyc.js';
import {
  overview,
  listUsers,
  userDetail,
  setSuspended,
  impersonate,
  listAccounts,
  listSubscriptions,
  queryAudit,
  broadcast,
  setContent,
  botsWithStrategies,
  masterSummary,
} from '../services/adminOps.js';
import { audit } from '../services/audit.js';
import {
  adviseUser,
  userPositions,
  userTradeHistory,
  tradeHistory,
} from '../services/positions.js';
import { currentVersions, publishDisclosure } from '../services/disclosures.js';

/** Adds the operations screens' endpoints to the admin router (which already requires 2FA). */
export function adminOpsRoutes(r) {
  const actor = (req) => req.user.id;
  const docParams = z.object({ doc: z.enum(LEGAL_DOCS) });
  const statusQuery = z.object({
    status: z.string().max(30).optional(),
    state: z.string().max(30).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  });
  const tradeHistoryQuery = z
    .object({
      before: z.coerce.date().optional(),
      beforeId: z
        .string()
        .regex(/^[a-f0-9]{24}$/i)
        .optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    })
    .superRefine((query, ctx) => {
      if (Boolean(query.before) !== Boolean(query.beforeId))
        ctx.addIssue({ code: 'custom', message: 'Both cursor fields are required together.' });
    });

  r.get(
    '/trades',
    validate({
      query: z
        .object({
          source: z.enum(['customers', 'agent']).default('customers'),
          before: z.coerce.date().optional(),
          beforeId: z
            .string()
            .regex(/^[a-f0-9]{24}$/i)
            .optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        })
        .refine((q) => Boolean(q.before) === Boolean(q.beforeId), {
          message: 'Both cursor fields are required together.',
        }),
    }),
    async (req, res) => res.json(await tradeHistory(req.valid.query)),
  );

  // ----- overview, users -----
  r.get('/overview', async (_req, res) => res.json(await overview()));
  r.get('/users', validate({ query: usersQuerySchema }), async (req, res) =>
    res.json(await listUsers(req.valid.query)),
  );
  r.get('/users/:id', validate({ params: idParams }), async (req, res) =>
    res.json(await userDetail(req.valid.params.id)),
  );
  // A customer's live positions (refreshed from MetaApi), and the AI's recommendation on them.
  r.get('/users/:id/positions', validate({ params: idParams }), async (req, res) =>
    res.json(await userPositions(req.valid.params.id)),
  );
  r.get(
    '/users/:id/trades',
    validate({ params: idParams, query: tradeHistoryQuery }),
    async (req, res) => res.json(await userTradeHistory(req.valid.params.id, req.valid.query)),
  );
  r.post('/users/:id/advice', validate({ params: idParams }), async (req, res) =>
    res.json(await adviseUser(actor(req), req.valid.params.id, req)),
  );
  r.post(
    '/users/:id/suspend',
    validate({ params: idParams, body: suspendSchema }),
    async (req, res) => {
      await setSuspended(actor(req), req.valid.params.id, req.body, req);
      res.json(await userDetail(req.valid.params.id));
    },
  );
  r.post('/users/:id/impersonate', validate({ params: idParams }), async (req, res) => {
    const accessToken = await impersonate(actor(req), req.user.sid, req.valid.params.id, req);
    res.json({ accessToken, readOnly: true, expiresInSeconds: 900 });
  });

  // ----- accounts, subscriptions, audit -----
  r.get('/accounts', validate({ query: statusQuery }), async (req, res) =>
    res.json({ accounts: await listAccounts(req.valid.query) }),
  );
  r.get('/subscriptions', validate({ query: statusQuery }), async (req, res) =>
    res.json({ subscriptions: await listSubscriptions(req.valid.query) }),
  );
  r.get(
    '/audit',
    requireRole('super_admin'),
    validate({ query: auditQuerySchema }),
    async (req, res) => res.json(await queryAudit(req.valid.query)),
  );

  // ----- KYC -----
  r.get('/kyc', validate({ query: statusQuery }), async (req, res) =>
    res.json({ submissions: await listKyc({ status: req.valid.query.status ?? 'pending' }) }),
  );
  r.get('/kyc/:id', validate({ params: idParams }), async (req, res) =>
    res.json({ submission: await openKyc(actor(req), req.valid.params.id, req) }),
  );
  r.post(
    '/kyc/:id/review',
    validate({ params: idParams, body: kycReviewSchema }),
    async (req, res) => {
      await reviewKyc(actor(req), req.valid.params.id, req.body, req);
      res.json({ ok: true });
    },
  );

  // ----- broadcast and legal pages -----
  r.post(
    '/broadcast',
    requireRole('super_admin'),
    validate({ body: broadcastSchema }),
    async (req, res) => res.json(await broadcast(actor(req), req.body, req)),
  );
  r.put(
    '/content/:doc',
    requireRole('super_admin'),
    validate({ params: docParams, body: contentSchema }),
    async (req, res) => {
      await setContent(actor(req), req.valid.params.doc, req.body, req);
      res.json({ ok: true });
    },
  );

  r.put(
    '/disclosures/:doc',
    requireRole('super_admin'),
    validate({
      params: z.object({ doc: z.enum(['risk', 'predictions']) }),
      body: publishDisclosureSchema,
    }),
    async (req, res) => {
      res.json(await publishDisclosure(actor(req), req.valid.params.doc, req.body, req));
    },
  );
  r.get('/disclosures', async (_req, res) => res.json({ versions: await currentVersions() }));

  // ----- bots and kill switches -----
  r.get('/bots', async (_req, res) => {
    const bots = await botsWithStrategies();
    const global = await getGlobalKill();
    const masters = await Promise.all(bots.map((b) => masterSummary(b)));
    res.json({ bots: bots.map((b, i) => publicBot(b, { master: masters[i] })), global });
  });
  r.post(
    '/bots',
    requireRole('super_admin'),
    validate({ body: createBotSchema }),
    async (req, res) => {
      const out = await createBot(actor(req), req.body, req);
      // The only time these are ever shown.
      res.status(201).json({
        bot: publicBot(out.bot),
        apiKey: out.apiKey,
        signingSecret: out.signingSecret,
        notice: 'Copy both values now. They are not shown again.',
      });
    },
  );
  r.post(
    '/bots/:id/rotate',
    requireRole('super_admin'),
    validate({ params: idParams }),
    async (req, res) => {
      const out = await rotateCredentials(actor(req), req.valid.params.id, req);
      res.json({ bot: publicBot(out.bot), apiKey: out.apiKey, signingSecret: out.signingSecret });
    },
  );
  r.get('/bots/:id/events', validate({ params: idParams }), async (req, res) => {
    const events = await BotEvent.find({ bot: req.valid.params.id }).sort({ at: -1 }).limit(50);
    res.json({ events });
  });
  r.post(
    '/bots/:id/enabled',
    requireRole('super_admin'),
    validate({ params: idParams, body: z.object({ enabled: z.boolean() }).strict() }),
    async (req, res) => {
      const bot = await Bot.findByIdAndUpdate(
        req.valid.params.id,
        { enabled: req.body.enabled },
        { new: true },
      );
      if (!bot) throw new AppError(404, 'not_found', 'Bot not found.');
      await audit(req, {
        actor: actor(req),
        action: 'bot.enabled',
        target: { kind: 'bot', id: bot._id },
        after: { enabled: bot.enabled },
      });
      res.json({ bot: publicBot(bot) });
    },
  );
  r.post(
    '/strategies/:id/kill-switch',
    validate({ params: idParams, body: killSwitchSchema }),
    async (req, res) =>
      res.json(await setStrategyMode(actor(req), req.valid.params.id, req.body, req)),
  );
  r.post(
    '/kill-switch',
    requireRole('super_admin'),
    validate({ body: killSwitchSchema }),
    async (req, res) => res.json(await setGlobalMode(actor(req), req.body, req)),
  );

  // ----- predictions -----
  r.get('/predictions', async (req, res) => {
    const filter = {};
    for (const k of ['status', 'symbol', 'bot'])
      if (typeof req.query[k] === 'string') filter[k] = req.query[k];
    if (req.query.open === 'true') filter.resolved = false;
    const rows = await Prediction.find(filter)
      .sort({ publishedAt: -1 })
      .limit(Math.min(Number(req.query.limit) || 100, 200))
      .populate('bot', 'name');
    res.json({ predictions: rows.map((p) => viewOf(p, 'full')) });
  });
  r.get('/predictions/accuracy', async (_req, res) =>
    res.json({ bots: await botAccuracy(), overall: await trackRecord() }),
  );
  r.post(
    '/predictions/:id/override',
    requireRole('super_admin'),
    validate({ params: idParams, body: overridePredictionSchema }),
    async (req, res) => {
      const p = await overridePrediction(actor(req), req.valid.params.id, req.body, req);
      res.json({ prediction: viewOf(await p.populate('bot', 'name'), 'full') });
    },
  );
}

import { z } from 'zod';
import { Router } from 'express';
import {
  onboardingPatchSchema,
  riskAnswersSchema,
  acceptDisclosureSchema,
  profilePatchSchema,
  deleteAccountSchema,
  activityQuerySchema,
  summaryQuerySchema,
} from '@nouveau/shared/experience-schemas';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/User.js';
import { AppError } from '../lib/errors.js';
import { exportData, exportTradesCsv, exportFeesCsv } from '../services/exportData.js';
import {
  publicMe,
  updateProfile,
  patchOnboarding,
  saveRiskProfile,
  acceptDisclosure,
  riskQuestions,
  getSummary,
  getActivity,
  getAnalytics,
  getReferrals,
  deleteAccount,
} from '../services/me.js';
import { userTradeHistory } from '../services/positions.js';

const historyQuery = z
  .object({
    before: z.coerce.date().optional(),
    beforeId: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine((q) => Boolean(q.before) === Boolean(q.beforeId), {
    message: 'Both cursor fields are required together.',
  });

/** The signed-in person: profile, setup, dashboard data, referrals and closing the account. */
/** @param {{sensitive: import('express').RequestHandler}} limiters */
export function meRouter(limiters) {
  const r = Router();
  r.use(authenticate);
  const load = (req) => User.findById(req.user.id);

  r.get('/', async (req, res) => res.json({ user: await publicMe(await load(req)) }));

  r.patch('/', validate({ body: profilePatchSchema }), async (req, res) => {
    res.json({ user: await publicMe(await updateProfile(req.user.id, req.body)) });
  });

  r.get('/onboarding', async (req, res) => {
    res.json({ user: await publicMe(await load(req)), questions: riskQuestions() });
  });
  r.patch('/onboarding', validate({ body: onboardingPatchSchema }), async (req, res) => {
    res.json({ user: await publicMe(await patchOnboarding(req.user.id, req.body, req)) });
  });
  r.post('/risk-profile', validate({ body: riskAnswersSchema }), async (req, res) => {
    res.json({ user: await publicMe(await saveRiskProfile(req.user.id, req.body.answers, req)) });
  });
  r.post('/disclosures', validate({ body: acceptDisclosureSchema }), async (req, res) => {
    res.json({ user: await publicMe(await acceptDisclosure(req.user.id, req.body, req)) });
  });

  r.get('/summary', validate({ query: summaryQuerySchema }), async (req, res) => {
    res.json(await getSummary(await load(req), req.valid.query));
  });
  r.get('/activity', validate({ query: activityQuerySchema }), async (req, res) => {
    res.json(await getActivity(await load(req), req.valid.query));
  });
  // The customer's own closed trades, newest first. The user id comes from the session only.
  r.get('/trades', validate({ query: historyQuery }), async (req, res) =>
    res.json(await userTradeHistory(req.user.id, req.valid.query)),
  );

  r.get('/analytics', async (req, res) => {
    res.json({ strategies: await getAnalytics(await load(req)) });
  });
  r.get('/referrals', async (req, res) => res.json(await getReferrals(await load(req))));

  // Download your data: everything as JSON, and trades and fee statements as spreadsheets.
  const download = (res, name, type, body) => {
    if (res.req.user.impersonatedBy)
      throw new AppError(
        403,
        'read_only',
        'Downloads are not available while viewing as a customer.',
      );
    res.set({
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    res.send(body);
  };
  r.get('/export/data.json', limiters.sensitive, async (req, res) =>
    download(
      res,
      'nouveau-my-data.json',
      'application/json',
      JSON.stringify(await exportData(req.user.id, req), null, 2),
    ),
  );
  r.get('/export/trades.csv', limiters.sensitive, async (req, res) =>
    download(res, 'nouveau-trades.csv', 'text/csv', await exportTradesCsv(req.user.id)),
  );
  r.get('/export/fees.csv', limiters.sensitive, async (req, res) =>
    download(res, 'nouveau-fee-statements.csv', 'text/csv', await exportFeesCsv(req.user.id)),
  );

  r.post(
    '/delete',
    limiters.sensitive,
    validate({ body: deleteAccountSchema }),
    async (req, res) => {
      await deleteAccount(req.user.id, req.body, req);
      res.status(204).end();
    },
  );
  return r;
}

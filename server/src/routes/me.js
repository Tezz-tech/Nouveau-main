import { Router } from 'express';
import {
  onboardingPatchSchema,
  riskAnswersSchema,
  acceptDisclosureSchema,
  profilePatchSchema,
  deleteAccountSchema,
  activityQuerySchema,
  summaryQuerySchema,
} from '@nouveau/shared/experience';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/User.js';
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

/** The signed-in person: profile, setup, dashboard data, referrals and closing the account. */
/** @param {{sensitive: import('express').RequestHandler}} limiters */
export function meRouter(limiters) {
  const r = Router();
  r.use(authenticate);
  const load = (req) => User.findById(req.user.id);

  r.get('/', async (req, res) => res.json({ user: publicMe(await load(req)) }));

  r.patch('/', validate({ body: profilePatchSchema }), async (req, res) => {
    res.json({ user: publicMe(await updateProfile(req.user.id, req.body, req)) });
  });

  r.get('/onboarding', async (req, res) => {
    res.json({ user: publicMe(await load(req)), questions: riskQuestions() });
  });
  r.patch('/onboarding', validate({ body: onboardingPatchSchema }), async (req, res) => {
    res.json({ user: publicMe(await patchOnboarding(req.user.id, req.body, req)) });
  });
  r.post('/risk-profile', validate({ body: riskAnswersSchema }), async (req, res) => {
    res.json({ user: publicMe(await saveRiskProfile(req.user.id, req.body.answers, req)) });
  });
  r.post('/disclosures', validate({ body: acceptDisclosureSchema }), async (req, res) => {
    res.json({ user: publicMe(await acceptDisclosure(req.user.id, req.body, req)) });
  });

  r.get('/summary', validate({ query: summaryQuerySchema }), async (req, res) => {
    res.json(await getSummary(await load(req), req.valid.query));
  });
  r.get('/activity', validate({ query: activityQuerySchema }), async (req, res) => {
    res.json(await getActivity(await load(req), req.valid.query));
  });
  r.get('/analytics', async (req, res) => {
    res.json({ strategies: await getAnalytics(await load(req)) });
  });
  r.get('/referrals', async (req, res) => res.json(await getReferrals(await load(req))));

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

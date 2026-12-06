import { Router } from 'express';
import { z } from 'zod';
import { LEGAL_DOCS } from '@nouveau/shared/admin';
import { validate } from '../middleware/validate.js';
import { getSettings } from '../services/settings.js';
import { getContent } from '../services/adminOps.js';
import { trackRecord, history } from '../services/predictions.js';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

/** Things anyone may read: footer text, edited legal pages, and the public track record. */
export function publicRouter() {
  const r = Router();

  r.get('/', async (_req, res) => {
    const s = await getSettings();
    res.json({
      regulatorText: s.regulatorText,
      maintenanceMode: s.maintenanceMode,
      // Empty means everyone. Used to trim the country list at sign-up.
      allowedCountries: s.allowedCountries,
      riskToleranceMode: s.riskToleranceMode,
      usdNgnRate: s.usdNgnRate,
      emailPaused: env.MAIL_MODE === 'off',
      recommendedBroker:
        s.recommendedBrokerName && s.recommendedBrokerUrl
          ? { name: s.recommendedBrokerName, url: s.recommendedBrokerUrl }
          : null,
    });
  });

  // A super admin's edit of a policy page. Null means "use the page that shipped with the app".
  r.get(
    '/content/:doc',
    validate({ params: z.object({ doc: z.enum(LEGAL_DOCS) }) }),
    async (req, res) => {
      const c = await getContent(req.valid.params.doc);
      res.json({ markdown: c?.markdown ?? null, updatedAt: c?.updatedAt ?? null });
    },
  );

  // The track record, with only resolved predictions in the list. Losses and expiries are all there.
  r.get('/track-record', async (_req, res) => {
    const s = await getSettings();
    if (!s.predictionsEnabled) throw new AppError(404, 'not_found', 'Not found.');
    const [record, items] = await Promise.all([
      trackRecord({ publicOnly: true }),
      history({ limit: 50, publicOnly: true }),
    ]);
    res.json({ ...record, recent: items });
  });
  return r;
}

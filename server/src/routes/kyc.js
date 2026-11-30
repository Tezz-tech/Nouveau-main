import express, { Router } from 'express';
import { kycSubmitSchema } from '@nouveau/shared/admin';
import { authenticate, requireVerifiedEmail } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { submitKyc, kycStatusFor } from '../services/kyc.js';

/**
 * Identity documents. This router brings its own JSON parser with a larger limit, because the
 * documents travel as base64 and the global parser stops at 100 KB.
 * @param {{sensitive: import('express').RequestHandler}} limiters
 */
export function kycRouter(limiters) {
  const r = Router();
  r.use(express.json({ limit: '9mb' }));
  r.use(authenticate);

  r.get('/', async (req, res) => res.json(await kycStatusFor(req.user.id)));
  r.post(
    '/',
    limiters.sensitive,
    requireVerifiedEmail,
    validate({ body: kycSubmitSchema }),
    async (req, res) => {
      await submitKyc(req.user.id, req.body, req);
      res.status(201).json(await kycStatusFor(req.user.id));
    },
  );
  return r;
}

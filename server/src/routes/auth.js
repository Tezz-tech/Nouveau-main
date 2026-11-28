import { Router } from 'express';
import { z } from 'zod';
import {
  registerSchema,
  loginSchema,
  tokenSchema,
  emailOnlySchema,
  resetPasswordSchema,
  changePasswordSchema,
  totpCodeSchema,
  disable2faSchema,
} from '@nouveau/shared/auth';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { originGuard } from '../middleware/security.js';
import * as auth from '../services/auth.js';
import { User } from '../models/User.js';

export const REFRESH_COOKIE = 'nv_rt';

const cookieOptions = (expiresAt) => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
  path: '/api/auth',
  expires: expiresAt,
});

/** Send the access token in the body and the refresh token as an httpOnly cookie. */
function sendSession(res, status, { user, accessToken, refreshToken, expiresAt }) {
  res.cookie(REFRESH_COOKIE, refreshToken, cookieOptions(expiresAt));
  res.status(status).json({ user, accessToken });
}

/** @param {{auth: import('express').RequestHandler}} limiters */
export function authRouter(limiters) {
  const r = Router();
  const strict = limiters.auth;

  r.post('/register', strict, validate({ body: registerSchema }), async (req, res) => {
    sendSession(res, 201, await auth.register(req.body, req));
  });

  r.post('/login', strict, validate({ body: loginSchema }), async (req, res) => {
    sendSession(res, 200, await auth.login(req.body, req));
  });

  r.post('/refresh', originGuard, async (req, res) => {
    sendSession(res, 200, await auth.refresh(req.cookies?.[REFRESH_COOKIE], req));
  });

  r.post('/logout', originGuard, async (req, res) => {
    await auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    res.status(204).end();
  });

  r.post('/verify-email', strict, validate({ body: tokenSchema }), async (req, res) => {
    await auth.verifyEmail(req.body.token, req);
    res.json({ ok: true });
  });

  r.post('/resend-verification', strict, authenticate, async (req, res) => {
    await auth.resendVerification(req.user.id);
    res.json({ ok: true });
  });

  r.post('/forgot-password', strict, validate({ body: emailOnlySchema }), async (req, res) => {
    await auth.forgotPassword(req.body.email, req);
    res.json({ ok: true }); // identical response whether or not the email exists
  });

  r.post('/reset-password', strict, validate({ body: resetPasswordSchema }), async (req, res) => {
    await auth.resetPassword(req.body, req);
    res.json({ ok: true });
  });

  r.post('/unlock', strict, validate({ body: tokenSchema }), async (req, res) => {
    await auth.unlock(req.body.token, req);
    res.json({ ok: true });
  });

  r.get('/me', authenticate, async (req, res) => {
    res.json({ user: await User.findById(req.user.id) });
  });

  r.post(
    '/change-password',
    strict,
    authenticate,
    validate({ body: changePasswordSchema }),
    async (req, res) => {
      await auth.changePassword(req.user.id, req.body, req.user.sid, req);
      res.json({ ok: true });
    },
  );

  // ----- Two-factor -----
  r.post('/2fa/setup', strict, authenticate, async (req, res) => {
    res.json(await auth.setupTwoFactor(req.user.id));
  });

  r.post(
    '/2fa/enable',
    strict,
    authenticate,
    validate({ body: totpCodeSchema }),
    async (req, res) => {
      res.json(await auth.enableTwoFactor(req.user.id, req.body.code, req.user.sid, req));
    },
  );

  r.post(
    '/2fa/disable',
    strict,
    authenticate,
    validate({ body: disable2faSchema }),
    async (req, res) => {
      await auth.disableTwoFactor(req.user.id, req.body, req);
      res.json({ ok: true });
    },
  );

  r.get('/2fa/recovery-codes', authenticate, async (req, res) => {
    res.json({ remaining: await auth.recoveryCodesRemaining(req.user.id) });
  });

  r.post(
    '/2fa/recovery-codes',
    strict,
    authenticate,
    validate({ body: disable2faSchema }), // same proof as disabling: password + current code
    async (req, res) => {
      res.json(await auth.regenerateRecoveryCodes(req.user.id, req.body, req));
    },
  );

  // ----- Sessions -----
  r.get('/sessions', authenticate, async (req, res) => {
    res.json({ sessions: await auth.listSessions(req.user.id, req.user.sid) });
  });

  r.delete(
    '/sessions/:id',
    authenticate,
    validate({ params: z.object({ id: z.string().uuid() }) }),
    async (req, res) => {
      await auth.revokeSession(req.user.id, req.valid.params.id, req);
      res.status(204).end();
    },
  );

  r.post('/sessions/revoke-others', authenticate, async (req, res) => {
    await auth.revokeOtherSessions(req.user.id, req.user.sid);
    res.status(204).end();
  });

  return r;
}

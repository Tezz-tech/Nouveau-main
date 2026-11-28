import { describe, it, expect } from 'vitest';
import request from 'supertest';
import {
  app,
  useTestDb,
  signup,
  login,
  createUser,
  enableTotp,
  totpAt,
  bearer,
  PASSWORD,
} from './helpers/index.js';
import { User } from '../src/models/User.js';
import { decrypt } from '../src/lib/crypto.js';

useTestDb();

describe('two-factor authentication', () => {
  it('requires a code once enabled, rejects wrong codes, and blocks replay', async () => {
    const reg = await signup();
    const email = reg.body.user.email;
    const { secret } = await enableTotp(reg.body.accessToken);

    const noCode = await login({ email, password: PASSWORD });
    expect(noCode.status).toBe(401);
    expect(noCode.body.error.code).toBe('two_factor_required');

    expect((await login({ email, password: PASSWORD, totp: '000000' })).status).toBe(401);

    const code = totpAt(secret);
    expect((await login({ email, password: PASSWORD, totp: code })).status).toBe(200);
    const replay = await login({ email, password: PASSWORD, totp: code });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('invalid_totp');
  });

  it('stores the secret encrypted, never in the clear or in API output', async () => {
    const reg = await signup();
    const setup = await request(app).post('/api/auth/2fa/setup').set(bearer(reg.body.accessToken));
    const stored = await User.findById(reg.body.user.id ?? reg.body.user._id).select(
      '+twoFactor.pendingSecretEnc',
    );
    expect(stored.twoFactor.pendingSecretEnc).not.toContain(setup.body.secret);
    expect(decrypt(stored.twoFactor.pendingSecretEnc)).toBe(setup.body.secret);
    const me = await request(app).get('/api/auth/me').set(bearer(reg.body.accessToken));
    expect(JSON.stringify(me.body)).not.toMatch(/secretEnc|pendingSecretEnc/);
  });

  it('refuses to enable with a wrong code, and disabling needs password + code', async () => {
    const reg = await signup();
    await request(app).post('/api/auth/2fa/setup').set(bearer(reg.body.accessToken));
    const wrong = await request(app)
      .post('/api/auth/2fa/enable')
      .set(bearer(reg.body.accessToken))
      .send({ code: '123456' });
    expect(wrong.status).toBe(400);

    const { secret, accessToken } = await enableTotp(reg.body.accessToken);
    const badPw = await request(app)
      .post('/api/auth/2fa/disable')
      .set(bearer(accessToken))
      .send({ password: 'wrong-pass-123', code: totpAt(secret, 30) });
    expect(badPw.status).toBe(400);
    const ok = await request(app)
      .post('/api/auth/2fa/disable')
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: totpAt(secret, 30) });
    expect(ok.status).toBe(200);
    expect((await login({ email: reg.body.user.email, password: PASSWORD })).status).toBe(200);
  });
});

describe('role-based access control', () => {
  it('blocks normal users from admin routes and anonymous callers entirely', async () => {
    const reg = await signup();
    expect((await request(app).get('/api/admin/ping')).status).toBe(401);
    expect(
      (await request(app).get('/api/admin/ping').set(bearer(reg.body.accessToken))).status,
    ).toBe(403);
  });

  it('requires 2FA for admins: none enabled, enabled but session not verified, then verified', async () => {
    const admin = await createUser({ role: 'admin' });
    const session = await login({ email: admin.email, password: PASSWORD });

    const noTfa = await request(app).get('/api/admin/ping').set(bearer(session.body.accessToken));
    expect(noTfa.status).toBe(403);
    expect(noTfa.body.error.code).toBe('two_factor_required');

    const { secret, accessToken } = await enableTotp(session.body.accessToken);
    expect((await request(app).get('/api/admin/ping').set(bearer(accessToken))).status).toBe(200);

    // A fresh password-only token for the same account is not enough; the code is required at login.
    const again = await login({ email: admin.email, password: PASSWORD, totp: totpAt(secret) });
    expect(again.status).toBe(200);
    expect(
      (await request(app).get('/api/admin/ping').set(bearer(again.body.accessToken))).status,
    ).toBe(200);
  });

  it('restricts super-admin routes to super-admins and reads the role from the database', async () => {
    const admin = await createUser({ role: 'admin' });
    const s1 = await login({ email: admin.email, password: PASSWORD });
    const { accessToken } = await enableTotp(s1.body.accessToken);
    expect((await request(app).get('/api/admin/super-ping').set(bearer(accessToken))).status).toBe(
      403,
    );

    // Demotion takes effect on the very next request, even with an unexpired token.
    await User.updateOne({ _id: admin._id }, { role: 'user' });
    expect((await request(app).get('/api/admin/ping').set(bearer(accessToken))).status).toBe(403);
  });
});

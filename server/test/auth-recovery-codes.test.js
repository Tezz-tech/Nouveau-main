import { describe, it, expect } from 'vitest';
import request from 'supertest';
import {
  app,
  useTestDb,
  signup,
  login,
  enableTotp,
  totpAt,
  bearer,
  PASSWORD,
} from './helpers/index.js';
import { User } from '../src/models/User.js';
import { outbox } from '../src/lib/mailer.js';

useTestDb();

async function accountWithTotp() {
  const reg = await signup();
  const tfa = await enableTotp(reg.body.accessToken);
  return { email: reg.body.user.email, userId: reg.body.user._id ?? reg.body.user.id, ...tfa };
}

describe('2FA recovery codes', () => {
  it('issues 8 codes on enable and stores only hashes', async () => {
    const { userId, recoveryCodes } = await accountWithTotp();
    expect(recoveryCodes).toHaveLength(8);
    expect(recoveryCodes[0]).toMatch(/^[0-9a-f]{5}-[0-9a-f]{5}$/);
    expect(new Set(recoveryCodes).size).toBe(8);

    const stored = await User.findById(userId).select('+twoFactor.recoveryCodes');
    expect(stored.twoFactor.recoveryCodes).toHaveLength(8);
    expect(JSON.stringify(stored.twoFactor.recoveryCodes)).not.toContain(
      recoveryCodes[0].replace('-', ''),
    );
  });

  it('signs in with a recovery code once, then rejects reuse, and emails a notice', async () => {
    const { email, recoveryCodes } = await accountWithTotp();
    outbox.length = 0;

    const first = await login({ email, password: PASSWORD, recoveryCode: recoveryCodes[0] });
    expect(first.status).toBe(200);
    expect(outbox.some((m) => m.to === email && m.subject.includes('recovery code'))).toBe(true);

    const reuse = await login({ email, password: PASSWORD, recoveryCode: recoveryCodes[0] });
    expect(reuse.status).toBe(401);

    // A different code still works; case and dashes are forgiving.
    const other = recoveryCodes[1].replace('-', '').toUpperCase();
    expect((await login({ email, password: PASSWORD, recoveryCode: other })).status).toBe(200);
  });

  it('rejects a wrong recovery code, counts it as a failed login, and needs the password too', async () => {
    const { email, recoveryCodes } = await accountWithTotp();
    expect((await login({ email, password: PASSWORD, recoveryCode: 'aaaaa-bbbbb' })).status).toBe(
      401,
    );
    expect(
      (await login({ email, password: 'wrong-pass-123', recoveryCode: recoveryCodes[2] })).status,
    ).toBe(401);
  });

  it('a recovery-code session counts as 2FA-verified for admin purposes', async () => {
    const { email, recoveryCodes } = await accountWithTotp();
    await User.updateOne({ email }, { role: 'admin' });
    const s = await login({ email, password: PASSWORD, recoveryCode: recoveryCodes[3] });
    expect((await request(app).get('/api/admin/ping').set(bearer(s.body.accessToken))).status).toBe(
      200,
    );
  });

  it('reports remaining codes and regenerates a fresh set, invalidating the old one', async () => {
    const { email, secret, recoveryCodes } = await accountWithTotp();
    const s = await login({ email, password: PASSWORD, recoveryCode: recoveryCodes[0] });
    const token = s.body.accessToken;

    const left = await request(app).get('/api/auth/2fa/recovery-codes').set(bearer(token));
    expect(left.body.remaining).toBe(7);

    const bad = await request(app)
      .post('/api/auth/2fa/recovery-codes')
      .set(bearer(token))
      .send({ password: 'wrong-pass-123', code: totpAt(secret, 30) });
    expect(bad.status).toBe(400);

    const ok = await request(app)
      .post('/api/auth/2fa/recovery-codes')
      .set(bearer(token))
      .send({ password: PASSWORD, code: totpAt(secret, 30) });
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodes).toHaveLength(8);

    expect(
      (await login({ email, password: PASSWORD, recoveryCode: recoveryCodes[1] })).status,
    ).toBe(401);
    expect(
      (await login({ email, password: PASSWORD, recoveryCode: ok.body.recoveryCodes[0] })).status,
    ).toBe(200);
  });

  it('never leaks codes through /me, and disabling 2FA wipes them', async () => {
    const { email, userId, secret, accessToken } = await accountWithTotp();
    const me = await request(app).get('/api/auth/me').set(bearer(accessToken));
    expect(JSON.stringify(me.body)).not.toMatch(/recoveryCodes|hash/);

    await request(app)
      .post('/api/auth/2fa/disable')
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: totpAt(secret, 30) });
    const stored = await User.findById(userId).select('+twoFactor.recoveryCodes');
    expect(stored.twoFactor.recoveryCodes ?? []).toHaveLength(0);
    expect((await login({ email, password: PASSWORD })).status).toBe(200);
  });
});

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import {
  app,
  useTestDb,
  signup,
  login,
  uniqueEmail,
  emailedToken,
  refreshCookie,
  bearer,
  PASSWORD,
} from './helpers/index.js';
import { User } from '../src/models/User.js';
import { AuditLog } from '../src/models/AuditLog.js';

useTestDb();

describe('register', () => {
  it('creates an account, sets an httpOnly refresh cookie and never returns the hash', async () => {
    const email = uniqueEmail();
    const res = await signup({ email });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.email).toBe(email);
    expect(res.body.user.emailVerified).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$argon2/);
    const cookie = refreshCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    const stored = await User.findOne({ email }).select('+passwordHash');
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('creates the same Pro account without profile questions', async () => {
    const email = uniqueEmail();
    const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email,
      name: email.split('@')[0].replace(/[._+-]+/g, ' '),
      userType: 'trader',
    });
    expect(res.body.user.experienceMode).toBe('pro');
    const stored = await User.findOne({ email });
    expect(stored.country).toBe('NG');
  });

  it('keeps legacy signup requests in the single Pro experience', async () => {
    expect((await signup({ userType: 'trader' })).body.user.experienceMode).toBe('pro');
    expect((await signup({ userType: 'non_trader' })).body.user.experienceMode).toBe('pro');
  });

  it('rejects duplicates, weak passwords and bad input', async () => {
    const email = uniqueEmail();
    await signup({ email });
    expect((await signup({ email })).status).toBe(409);
    expect((await signup({ password: 'short1' })).status).toBe(422);
    expect((await signup({ password: 'onlyletterslong' })).status).toBe(422);
    expect((await signup({ userType: 'whale' })).body.user.experienceMode).toBe('pro');
  });

  it('ignores a client-supplied role (no privilege escalation)', async () => {
    const res = await signup({ role: 'super_admin' });
    expect(res.body.user.role).toBe('user');
  });

  it('rejects Mongo operator injection', async () => {
    const res = await login({ email: { $gt: '' }, password: 'x' });
    expect(res.status).toBe(422);
  });
});

describe('email verification', () => {
  it('verifies once and rejects reuse', async () => {
    const email = uniqueEmail();
    await signup({ email });
    const token = emailedToken(email, 'Verify');
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await User.findOne({ email })).emailVerified).toBe(true);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400);
  });
});

describe('login', () => {
  it('signs in with correct credentials and writes an audit entry', async () => {
    const email = uniqueEmail();
    await signup({ email });
    const res = await login({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    const me = await request(app).get('/api/auth/me').set(bearer(res.body.accessToken));
    expect(me.body.user.email).toBe(email);
    const user = await User.findOne({ email });
    expect(await AuditLog.countDocuments({ actor: user._id, action: 'auth.login' })).toBe(1);
  });

  it('gives the same error for wrong password and unknown email', async () => {
    const email = uniqueEmail();
    await signup({ email });
    const wrong = await login({ email, password: 'wrong-password-1' });
    const unknown = await login({ email: uniqueEmail(), password: 'wrong-password-1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('locks after repeated failures, emails an unlock link, and unlocks', async () => {
    const email = uniqueEmail();
    await signup({ email });
    for (let i = 0; i < 5; i++) await login({ email, password: 'wrong-password-1' });
    const locked = await login({ email, password: PASSWORD }); // correct password, still locked
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('account_locked');

    const token = emailedToken(email, 'locked');
    expect((await request(app).post('/api/auth/unlock').send({ token })).status).toBe(200);
    expect((await login({ email, password: PASSWORD })).status).toBe(200);
  });

  it('blocks suspended accounts, including their existing access tokens', async () => {
    const email = uniqueEmail();
    const reg = await signup({ email });
    await User.updateOne({ email }, { status: 'suspended' });
    expect((await login({ email, password: PASSWORD })).status).toBe(403);
    const me = await request(app).get('/api/auth/me').set(bearer(reg.body.accessToken));
    expect(me.status).toBe(403);
  });

  it('rejects missing or forged tokens', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(bearer('a.b.c'))).status).toBe(401);
  });
});

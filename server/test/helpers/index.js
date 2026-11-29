import mongoose from 'mongoose';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach } from 'vitest';
import { generateSync } from 'otplib';
import { CURRENT_DISCLOSURES } from '@nouveau/shared/experience';
import { createApp } from '../../src/app.js';
import { outbox } from '../../src/lib/mailer.js';
import { User } from '../../src/models/User.js';
import { hashPassword } from '../../src/services/auth.js';

export const PASSWORD = 'correct-horse-9';

/** Connect to this file's private database and reset the mail outbox between tests. */
export function useTestDb() {
  beforeAll(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI, { dbName: `t_${randomUUID().slice(0, 8)}` });
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(() => {
    outbox.length = 0;
  });
}

export const app = createApp(); // rate limits off under test

let n = 0;
export const uniqueEmail = () => `user${++n}_${randomUUID().slice(0, 6)}@example.com`;

export const signup = (overrides = {}, a = app) =>
  request(a)
    .post('/api/auth/register')
    .send({
      name: 'Ada Obi',
      email: uniqueEmail(),
      password: PASSWORD,
      country: 'NG',
      userType: 'non_trader',
      ...overrides,
    });

export const login = (body, a = app) => request(a).post('/api/auth/login').send(body);

/** Pull the emailed token for a recipient out of the outbox. */
export function emailedToken(to, subjectContains) {
  const mail = [...outbox]
    .reverse()
    .find((m) => m.to === to && m.subject.includes(subjectContains));
  if (!mail) throw new Error(`No "${subjectContains}" email sent to ${to}`);
  return new URL(mail.text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
}

export const refreshCookie = (res) =>
  res.headers['set-cookie']?.find((c) => c.startsWith('nv_rt='));
export const bearer = (token) => ({ Authorization: `Bearer ${token}` });
export const totpAt = (secret, offsetSeconds = 0) =>
  generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + offsetSeconds });

/** Create a verified user directly in the database with a given role. */
export async function createUser({ role = 'user', ...rest } = {}) {
  return User.create({
    name: 'Test User',
    email: uniqueEmail(),
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword(PASSWORD),
    role,
    userType: 'trader',
    experienceMode: 'pro',
    acceptances: [{ doc: 'risk', version: CURRENT_DISCLOSURES.risk, at: new Date() }],
    ...rest,
  });
}

/** Turn on 2FA for an account through the real API; returns the secret and an MFA-verified token. */
export async function enableTotp(accessToken) {
  const setup = await request(app).post('/api/auth/2fa/setup').set(bearer(accessToken));
  const enable = await request(app)
    .post('/api/auth/2fa/enable')
    .set(bearer(accessToken))
    .send({ code: totpAt(setup.body.secret, -30) });
  return {
    secret: setup.body.secret,
    accessToken: enable.body.accessToken,
    recoveryCodes: enable.body.recoveryCodes,
  };
}

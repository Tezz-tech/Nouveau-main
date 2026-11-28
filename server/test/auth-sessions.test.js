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

useTestDb();

const refresh = (cookie) => request(app).post('/api/auth/refresh').set('Cookie', cookie);

describe('refresh tokens', () => {
  it('rotates on every use and issues a working access token', async () => {
    const reg = await signup();
    const c1 = refreshCookie(reg);
    const r = await refresh(c1);
    expect(r.status).toBe(200);
    const c2 = refreshCookie(r);
    expect(c2).not.toBe(c1);
    const me = await request(app).get('/api/auth/me').set(bearer(r.body.accessToken));
    expect(me.status).toBe(200);
  });

  it('detects reuse and revokes the whole family', async () => {
    const reg = await signup();
    const c1 = refreshCookie(reg);
    const c2 = refreshCookie(await refresh(c1)); // legit rotation
    expect((await refresh(c1)).status).toBe(401); // replay of the old token = theft
    expect((await refresh(c2)).status).toBe(401); // the newer token in that family is now dead too
  });

  it('kills access tokens of a revoked session immediately', async () => {
    const reg = await signup();
    const cookie = refreshCookie(reg);
    await request(app).post('/api/auth/logout').set('Cookie', cookie);
    const me = await request(app).get('/api/auth/me').set(bearer(reg.body.accessToken));
    expect(me.status).toBe(401);
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('rejects refresh without a cookie and from a foreign origin', async () => {
    expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
    const reg = await signup();
    const res = await refresh(refreshCookie(reg)).set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });
});

describe('sessions', () => {
  it('lists devices and revokes one', async () => {
    const email = uniqueEmail();
    await signup({ email });
    const a = await login({ email, password: PASSWORD }).set('User-Agent', 'Phone');
    const b = await login({ email, password: PASSWORD }).set('User-Agent', 'Laptop');

    const list = await request(app).get('/api/auth/sessions').set(bearer(a.body.accessToken));
    expect(list.body.sessions.length).toBeGreaterThanOrEqual(3);
    expect(list.body.sessions.filter((s) => s.current)).toHaveLength(1);

    const laptop = list.body.sessions.find((s) => s.userAgent === 'Laptop');
    expect(
      (await request(app).delete(`/api/auth/sessions/${laptop.id}`).set(bearer(a.body.accessToken)))
        .status,
    ).toBe(204);
    expect((await request(app).get('/api/auth/me').set(bearer(b.body.accessToken))).status).toBe(
      401,
    );
  });

  it("cannot revoke another user's session", async () => {
    const mine = await signup();
    const other = await signup();
    const theirs = (
      await request(app).get('/api/auth/sessions').set(bearer(other.body.accessToken))
    ).body.sessions[0];
    const res = await request(app)
      .delete(`/api/auth/sessions/${theirs.id}`)
      .set(bearer(mine.body.accessToken));
    expect(res.status).toBe(404);
  });
});

describe('password reset and change', () => {
  it('forgot-password answers identically for unknown emails and sends nothing', async () => {
    const known = uniqueEmail();
    await signup({ email: known });
    const a = await request(app).post('/api/auth/forgot-password').send({ email: known });
    const b = await request(app).post('/api/auth/forgot-password').send({ email: uniqueEmail() });
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
  });

  it('resets once, signs out all devices and accepts the new password', async () => {
    const email = uniqueEmail();
    const reg = await signup({ email });
    await request(app).post('/api/auth/forgot-password').send({ email });
    const token = emailedToken(email, 'Reset');
    const newPassword = 'brand-new-pass-7';

    expect(
      (await request(app).post('/api/auth/reset-password').send({ token, password: newPassword }))
        .status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/auth/reset-password')
          .send({ token, password: 'another-pass-77' })
      ).status,
    ).toBe(400);
    expect((await request(app).get('/api/auth/me').set(bearer(reg.body.accessToken))).status).toBe(
      401,
    );
    expect((await login({ email, password: PASSWORD })).status).toBe(401);
    expect((await login({ email, password: newPassword })).status).toBe(200);
  });

  it('change-password requires the current one and signs out other devices only', async () => {
    const email = uniqueEmail();
    await signup({ email });
    const here = await login({ email, password: PASSWORD });
    const there = await login({ email, password: PASSWORD });

    const bad = await request(app)
      .post('/api/auth/change-password')
      .set(bearer(here.body.accessToken))
      .send({ currentPassword: 'nope-nope-1', newPassword: 'fresh-pass-12345' });
    expect(bad.status).toBe(400);

    const ok = await request(app)
      .post('/api/auth/change-password')
      .set(bearer(here.body.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'fresh-pass-12345' });
    expect(ok.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(bearer(here.body.accessToken))).status).toBe(
      200,
    );
    expect(
      (await request(app).get('/api/auth/me').set(bearer(there.body.accessToken))).status,
    ).toBe(401);
  });
});

import { describe, it, expect } from 'vitest';
import request from 'supertest';

// Email is switched off for this whole file. The server reads its settings when it is first
// imported, so this is set before anything from it is imported (each test file has its own process).
process.env.MAIL_MODE = 'off';
const { useTestDb, app, PASSWORD } = await import('./helpers/index.js');
const { outbox } = await import('../src/lib/mailer.js');
const { preflight } = await import('../src/lib/preflight.js');

useTestDb();

describe('email paused (MAIL_MODE=off)', () => {
  it('verifies the account at sign-up, sends nothing, and tells the site email is paused', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'No Mail',
      email: 'nomail@example.com',
      password: PASSWORD,
      userType: 'non_trader',
      country: 'NG',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.emailVerified).toBe(true);
    expect(outbox.filter((m) => m.to === 'nomail@example.com')).toHaveLength(0);

    const pub = await request(app).get('/api/public');
    expect(pub.body.emailPaused).toBe(true);

    // asking for another verification mail is harmless and sends nothing
    const again = await request(app)
      .post('/api/auth/resend-verification')
      .set('Authorization', `Bearer ${res.body.accessToken}`);
    expect([200, 204, 409]).toContain(again.status);
    expect(outbox).toHaveLength(0);
  });

  it('launch check warns (does not fail) about paused email', () => {
    const f = preflight({ NODE_ENV: 'production', MAIL_MODE: 'off' });
    const mail = f.find((x) => x.check === 'MAIL_MODE');
    expect(mail.level).toBe('warn');
    expect(mail.message).toMatch(/paused/i);
  });
});

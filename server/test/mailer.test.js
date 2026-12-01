import { describe, it, expect } from 'vitest';
import { sendWithResend } from '../src/lib/mailer.js';

describe('Resend mailer', () => {
  it('posts the message to Resend with the key as a bearer token', async () => {
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, init };
      return { ok: true };
    };
    await sendWithResend(
      { to: 'a@b.co', subject: 'Hi', text: 'Hello' },
      { fetchImpl, key: 're_test' },
    );
    expect(seen.url).toBe('https://api.resend.com/emails');
    expect(seen.init.headers.authorization).toBe('Bearer re_test');
    const body = JSON.parse(seen.init.body);
    expect(body).toMatchObject({ to: ['a@b.co'], subject: 'Hi', text: 'Hello' });
    expect(body.from).toBeTruthy();
  });

  it('throws with the provider reason, and never prints the key', async () => {
    const fetchImpl = async () => ({
      ok: false,
      status: 403,
      text: async () => 'domain not verified',
    });
    const err = await sendWithResend(
      { to: 'a@b.co', subject: 's', text: 't' },
      { fetchImpl, key: 're_secret' },
    ).catch((e) => e);
    expect(err.message).toMatch(/403.*domain not verified/);
    expect(err.message).not.toContain('re_secret');
  });
});

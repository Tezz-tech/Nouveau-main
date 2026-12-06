import { describe, it, expect } from 'vitest';
import { preflight, summarise } from '../src/lib/preflight.js';

const good = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'x'.repeat(48),
  ENCRYPTION_KEYS: '1:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG=',
  clientOrigins: ['https://app.nouveau.example'],
  API_PUBLIC_URL: 'https://api.nouveau.example',
  MONGODB_URI: 'mongodb+srv://u:p@cluster0.abc.mongodb.net/nouveau',
  REDIS_URL: 'rediss://default:p@redis.example:6380',
  queueMode: 'bullmq',
  COOKIE_SAMESITE: 'lax',
  METAAPI_MODE: 'live',
  PAYSTACK_MODE: 'live',
  NOWPAYMENTS_MODE: 'live',
  AI_MODE: 'live',
  GEMINI_MODEL: 'gemini-2.5-flash',
  PAYSTACK_SECRET_KEY: 'sk_live_abc',
  NOWPAYMENTS_SANDBOX: false,
  MAIL_MODE: 'smtp',
  SMTP_URL: 'smtps://u:p@smtp.example',
  MAIL_FROM: 'Nouveau <hello@nouveau.example>',
  LOG_LEVEL: 'info',
  METAAPI_COST_PER_ACCOUNT_USD: 3,
};
const by = (f, check) => f.find((x) => x.check === check)?.level;

describe('launch preflight', () => {
  it('passes a properly configured production environment', () => {
    const f = preflight(good);
    expect(summarise(f)).toMatchObject({ fail: 0, warn: 0 });
  });

  it('fails the development defaults that would be unsafe in production', () => {
    const f = preflight({
      ...good,
      NODE_ENV: 'development',
      JWT_ACCESS_SECRET: 'dev-only-jwt-secret-change-me-0123456789abcdef',
      ENCRYPTION_KEYS: '1:bm91dmVhdS1kZXYtb25seS1rZXktMDEyMzQ1Njc4OSE=',
    });
    for (const c of ['NODE_ENV', 'JWT_ACCESS_SECRET', 'ENCRYPTION_KEYS'])
      expect(by(f, c)).toBe('fail');
  });

  it('fails local addresses, plain http and a local Redis for the queue', () => {
    const f = preflight({
      ...good,
      clientOrigins: ['http://localhost:5173'],
      API_PUBLIC_URL: 'http://api.example',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/nouveau',
      REDIS_URL: 'redis://localhost:6379',
      queueMode: 'bullmq',
    });
    for (const c of ['CLIENT_ORIGINS', 'API_PUBLIC_URL', 'MONGODB_URI', 'REDIS_URL'])
      expect(by(f, c)).toBe('fail');
  });

  it('fails when email would go to the console', () => {
    expect(by(preflight({ ...good, MAIL_MODE: 'console' }), 'MAIL_MODE')).toBe('fail');
    expect(
      by(preflight({ ...good, MAIL_FROM: 'Nouveau <no-reply@nouveau.local>' }), 'MAIL_FROM'),
    ).toBe('fail');
  });

  it('warns, without failing, about a staged launch', () => {
    const f = preflight({
      ...good,
      PAYSTACK_MODE: 'mock',
      PAYSTACK_SECRET_KEY: undefined,
      NOWPAYMENTS_SANDBOX: true,
      COOKIE_SAMESITE: 'none',
      SEED_ADMIN_PASSWORD: 'left-in-the-env-1',
    });
    expect(by(f, 'PAYSTACK_MODE')).toBe('warn');
    expect(by(f, 'COOKIE_SAMESITE')).toBe('warn');
    expect(by(f, 'SEED_ADMIN_PASSWORD')).toBe('warn');
    expect(by(f, 'NOWPAYMENTS_SANDBOX')).toBe('warn');
    expect(summarise(f).fail).toBe(0);
    expect(
      by(preflight({ ...good, PAYSTACK_SECRET_KEY: 'sk_test_x' }), 'PAYSTACK_SECRET_KEY'),
    ).toBe('warn');
  });

  it('every finding says what to do, not just that something is wrong', () => {
    const f = preflight({ ...good, NODE_ENV: 'development', MAIL_MODE: 'console' });
    for (const x of f.filter((y) => y.level === 'fail'))
      expect(x.message.length).toBeGreaterThan(15);
  });
});

describe('mail through Resend', () => {
  it('counts Resend with a key as configured, and fails without one', () => {
    const ok = preflight({ ...good, MAIL_MODE: 'resend', RESEND_API_KEY: 're_abc' });
    expect(by(ok, 'MAIL_MODE')).toBe('ok');
    expect(by(preflight({ ...good, MAIL_MODE: 'resend' }), 'MAIL_MODE')).toBe('fail');
  });
});

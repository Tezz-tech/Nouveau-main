import { describe, it, expect } from 'vitest';
import pino from 'pino';
import { Writable } from 'node:stream';
import { REDACT_PATHS } from '../src/lib/logger.js';

/** Log an object through the real redaction list and return what was written. */
function logged(obj) {
  let out = '';
  const sink = new Writable({
    write(chunk, _enc, cb) {
      out += chunk;
      cb();
    },
  });
  pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, sink).info(obj);
  return out;
}

describe('logger redaction', () => {
  it('never writes passwords, tokens or auth headers', () => {
    const out = logged({
      body: { password: 'hunter2', tradingPassword: 'mt-secret', refreshToken: 'rt-123' },
      req: {
        headers: {
          authorization: 'Bearer abc',
          cookie: 'sid=xyz',
          'x-paystack-signature': 'sig-ps',
          'x-nowpayments-sig': 'sig-np',
        },
      },
      card: {
        authorization_code: 'AUTH_snake',
        authorizationCode: 'AUTH_camel',
        authorizationCodeEnc: 'v1:enc',
      },
    });
    for (const secret of [
      'hunter2',
      'mt-secret',
      'rt-123',
      'Bearer abc',
      'sid=xyz',
      'sig-ps',
      'sig-np',
      'AUTH_snake',
      'AUTH_camel',
      'v1:enc',
    ])
      expect(out).not.toContain(secret);
  });

  it('never writes bot credentials, two-step codes or identity documents', () => {
    const out = logged({
      bot: {
        apiKey: 'nvb_live_key',
        signingSecret: 'sign-secret',
        keyHash: 'hash-1',
        signingSecretEnc: 'v1:enc-sign',
      },
      req: { headers: { 'x-bot-key': 'hdr-bot-key', 'x-signature': 'hdr-signature' } },
      login: { totp: '123456', recoveryCode: 'RECOVERY-CODE' },
      file: { dataEnc: 'v1:kyc-doc' },
      user: { secretEnc: 'v1:totp-secret' },
    });
    for (const secret of [
      'nvb_live_key',
      'sign-secret',
      'hash-1',
      'v1:enc-sign',
      'hdr-bot-key',
      'hdr-signature',
      '123456',
      'RECOVERY-CODE',
      'v1:kyc-doc',
      'v1:totp-secret',
    ])
      expect(out).not.toContain(secret);
  });

  it('still logs ordinary fields', () => {
    expect(logged({ msg: 'ok', userId: 'u1', path: '/api/me' })).toContain('/api/me');
  });
});

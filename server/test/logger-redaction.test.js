import { describe, it, expect } from 'vitest';
import pino from 'pino';
import { Writable } from 'node:stream';
import { REDACT_PATHS } from '../src/lib/logger.js';

describe('logger redaction', () => {
  it('never writes passwords, tokens or auth headers', () => {
    let out = '';
    const sink = new Writable({
      write(chunk, _enc, cb) {
        out += chunk;
        cb();
      },
    });
    const log = pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, sink);
    log.info({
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
    ]) {
      expect(out).not.toContain(secret);
    }
  });
});

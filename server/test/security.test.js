import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { encrypt, decrypt, parseKeys, needsReencrypt } from '../src/lib/crypto.js';
import { sanitize, audit } from '../src/services/audit.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { useTestDb } from './helpers/index.js';

useTestDb();

describe('rate limiting', () => {
  it('throttles repeated auth attempts with a 429 in the standard error shape', async () => {
    const limited = createApp({ rateLimits: true });
    let last;
    for (let i = 0; i < 21; i++) {
      last = await request(limited)
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: 'whatever-123' });
    }
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('rate_limited');
  });
});

describe('encryption (AES-256-GCM)', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const a = encrypt('JBSWY3DPEHPK3PXP');
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(a).not.toBe(encrypt('JBSWY3DPEHPK3PXP'));
    expect(decrypt(a)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detects tampering', () => {
    const parts = encrypt('secret').split(':');
    parts[3] = Buffer.from('tampered-bytes').toString('base64url');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('supports key versioning and rejects malformed keys', () => {
    const k = Buffer.alloc(32, 1).toString('base64');
    expect([...parseKeys(`1:${k},2:${k}`).keys()]).toEqual([1, 2]);
    expect(() => parseKeys('1:short')).toThrow();
    expect(needsReencrypt(encrypt('x'))).toBe(false);
    expect(needsReencrypt('v0:a:b:c')).toBe(true);
  });
});

describe('audit log', () => {
  it('redacts sensitive fields in diffs', () => {
    const out = sanitize({
      email: 'a@b.com',
      passwordHash: 'x',
      nested: { apiKey: 'k', token: 't', ok: 1 },
    });
    expect(out).toEqual({
      email: 'a@b.com',
      passwordHash: '[REDACTED]',
      nested: { apiKey: '[REDACTED]', token: '[REDACTED]', ok: 1 },
    });
  });

  it('is append-only', async () => {
    await audit(null, { action: 'test.event' });
    const entry = await AuditLog.findOne({ action: 'test.event' });
    expect(entry).toBeTruthy();
    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toThrow('append-only');
    await expect(AuditLog.updateOne({ _id: entry._id }, { action: 'x' })).rejects.toThrow(
      'append-only',
    );
  });
});

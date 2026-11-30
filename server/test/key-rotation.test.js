import { describe, it, expect, vi } from 'vitest';
import { createCipheriv, randomBytes } from 'node:crypto';

// Two keys, as during a rotation. The highest version (2) encrypts new data.
const keys = vi.hoisted(() => {
  const k1 = Buffer.alloc(32, 1).toString('base64');
  const k2 = Buffer.alloc(32, 2).toString('base64');
  process.env.ENCRYPTION_KEYS = `1:${k1},2:${k2}`;
  return { k1: Buffer.from(k1, 'base64') };
});

import { useTestDb, createUser } from './helpers/index.js';
import { decrypt } from '../src/lib/crypto.js';
import { reencryptAll } from '../src/services/keyRotation.js';
import { User } from '../src/models/User.js';
import { PaymentMethod } from '../src/models/PaymentMethod.js';
import { Bot } from '../src/models/Bot.js';

useTestDb();

/** A value as it would have been written back when key 1 was the current key. */
function oldCiphertext(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keys.k1, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct].map((p, i) => (i ? p.toString('base64url') : p)).join(':');
}

describe('key rotation', () => {
  it('moves values written under the old key to the new one, and they still read the same', async () => {
    const user = await createUser({ twoFactor: { enabled: true } });
    await User.updateOne(
      { _id: user._id },
      { 'twoFactor.secretEnc': oldCiphertext('TOTP-SECRET-1') },
    );
    await PaymentMethod.collection.insertOne({
      user: user._id,
      signature: 'sig-1',
      authorizationCodeEnc: oldCiphertext('AUTH_old_card'),
      isLive: true,
      createdAt: new Date(),
    });
    await Bot.collection.insertOne({
      name: 'old bot',
      keyHash: 'h',
      signingSecretEnc: oldCiphertext('old-signing-secret'),
      enabled: true,
      createdAt: new Date(),
    });

    const result = await reencryptAll();
    expect(result.twoFactorSecrets).toMatchObject({ rotated: 1 });
    expect(result.savedCards).toMatchObject({ rotated: 1 });
    expect(result.botSigningSecrets).toMatchObject({ rotated: 1 });

    const u = await User.findById(user._id).select('+twoFactor.secretEnc');
    expect(u.twoFactor.secretEnc.startsWith('v2:')).toBe(true);
    expect(decrypt(u.twoFactor.secretEnc)).toBe('TOTP-SECRET-1');
    const card = await PaymentMethod.findOne({ user: user._id });
    expect(card.authorizationCodeEnc.startsWith('v2:')).toBe(true);
    expect(decrypt(card.authorizationCodeEnc)).toBe('AUTH_old_card');
    const bot = await Bot.findOne({ name: 'old bot' }).select('+signingSecretEnc');
    expect(decrypt(bot.signingSecretEnc)).toBe('old-signing-secret');
  });

  it('is safe to run again: nothing is left to rotate the second time', async () => {
    const user = await createUser({ twoFactor: { enabled: true } });
    await User.updateOne(
      { _id: user._id },
      { 'twoFactor.secretEnc': oldCiphertext('another-secret') },
    );
    await reencryptAll();
    const again = await reencryptAll();
    expect(again.twoFactorSecrets.rotated).toBe(0);
    expect(again.savedCards?.rotated ?? 0).toBe(0);
  });
});

import { encrypt, decrypt, needsReencrypt } from '../lib/crypto.js';
import { User } from '../models/User.js';
import { PaymentMethod } from '../models/PaymentMethod.js';
import { Bot } from '../models/Bot.js';
import { KycSubmission } from '../models/KycSubmission.js';
import { audit } from './audit.js';

/**
 * Re-encrypt everything stored under an older key version with the current one. Run it after
 * adding a new key to ENCRYPTION_KEYS and deploying, and before retiring the old key. Safe to
 * repeat: only values on an old version are touched, and each is decrypted and re-encrypted whole,
 * so a failure part-way leaves every value readable with one of the keys still configured.
 * @returns {Promise<Record<string, {checked: number, rotated: number}>>}
 */
export async function reencryptAll({ actor } = {}) {
  const out = {};
  const count = (name) => (out[name] ??= { checked: 0, rotated: 0 });
  const rotate = (name, value) => {
    count(name).checked++;
    if (!value || !needsReencrypt(value)) return null;
    count(name).rotated++;
    return encrypt(decrypt(value));
  };

  for await (const u of User.find({ 'twoFactor.secretEnc': { $exists: true } }).select(
    '+twoFactor.secretEnc +twoFactor.pendingSecretEnc',
  )) {
    const set = {};
    const a = rotate('twoFactorSecrets', u.twoFactor.secretEnc);
    if (a) set['twoFactor.secretEnc'] = a;
    if (u.twoFactor.pendingSecretEnc) {
      const b = rotate('twoFactorPending', u.twoFactor.pendingSecretEnc);
      if (b) set['twoFactor.pendingSecretEnc'] = b;
    }
    if (Object.keys(set).length) await User.updateOne({ _id: u._id }, set);
  }
  for await (const m of PaymentMethod.find({})) {
    const v = rotate('savedCards', m.authorizationCodeEnc);
    if (v) await PaymentMethod.updateOne({ _id: m._id }, { authorizationCodeEnc: v });
  }
  for await (const b of Bot.find({}).select('+signingSecretEnc')) {
    const v = rotate('botSigningSecrets', b.signingSecretEnc);
    if (v) await Bot.updateOne({ _id: b._id }, { signingSecretEnc: v });
  }
  for await (const s of KycSubmission.find({}).select('+files.dataEnc')) {
    let changed = false;
    for (const f of s.files) {
      const v = rotate('identityFiles', f.dataEnc);
      if (v) {
        f.dataEnc = v;
        changed = true;
      }
    }
    if (changed) await s.save();
  }
  await audit(null, { actor, action: 'keys.reencrypted', meta: out });
  return out;
}

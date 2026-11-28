import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Parse "1:base64,2:base64" into a Map(version -> 32-byte key).
 * @param {string} spec
 */
export function parseKeys(spec) {
  const keys = new Map();
  for (const part of spec.split(',')) {
    const [version, b64] = part.trim().split(':');
    const key = Buffer.from(b64 ?? '', 'base64');
    if (!version || key.length !== 32)
      throw new Error('ENCRYPTION_KEYS entries must be "version:base64(32 bytes)"');
    keys.set(Number(version), key);
  }
  return keys;
}

const keys = parseKeys(env.ENCRYPTION_KEYS);
const currentVersion = Math.max(...keys.keys());

/**
 * AES-256-GCM encrypt. Output: "v<version>:<iv>:<tag>:<ciphertext>" (base64url parts).
 * @param {string} plaintext
 */
export function encrypt(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys.get(currentVersion), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v' + currentVersion, iv, cipher.getAuthTag(), ct]
    .map((p, i) => (i === 0 ? p : p.toString('base64url')))
    .join(':');
}

/** Decrypt a value produced by {@link encrypt}, using whichever key version encrypted it. */
export function decrypt(payload) {
  const [v, iv, tag, ct] = payload.split(':');
  const key = keys.get(Number(v?.slice(1)));
  if (!key) throw new Error('Unknown encryption key version');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString(
    'utf8',
  );
}

/** True when the value was encrypted with an older key version (candidate for re-encryption). */
export const needsReencrypt = (payload) =>
  Number(payload.split(':')[0].slice(1)) !== currentVersion;

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** Cryptographically random URL-safe token. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

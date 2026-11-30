import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { sha256, randomToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { EmailToken } from '../models/EmailToken.js';
import { audit } from './audit.js';

const DAY = 86_400_000;

/** Short-lived access token. `sid` is the session (refresh family); `mfa` means TOTP was used. */
export function signAccessToken(user, { sid, mfa, mfaAt }) {
  return jwt.sign(
    { role: user.role, sid, mfa: !!mfa, ...(mfa && { mfaAt: mfaAt ?? Date.now() }) },
    env.JWT_ACCESS_SECRET,
    {
      subject: String(user._id ?? user.id),
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      algorithm: 'HS256',
    },
  );
}

/**
 * A 15-minute, read-only token that lets an admin see what a user sees. It rides on the admin's own
 * session, so signing out ends it, and every write is refused by the auth middleware.
 */
export function signImpersonationToken(target, { adminId, sid }) {
  return jwt.sign(
    { role: target.role, sid, mfa: false, ro: true, imp: String(adminId) },
    env.JWT_ACCESS_SECRET,
    {
      subject: String(target._id),
      expiresIn: 15 * 60,
      algorithm: 'HS256',
    },
  );
}

export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new AppError(401, 'invalid_token', 'Your session has expired. Please sign in again.');
  }
}

const meta = (req) => ({ userAgent: req?.get?.('user-agent')?.slice(0, 300), ip: req?.ip });

/** Start a new session (new family) or continue one (rotation passes `family`). */
export async function issueSession(user, { mfa = false, mfaAt, family = randomUUID(), req } = {}) {
  const refreshToken = randomToken(48);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY);
  await RefreshToken.create({
    user: user._id,
    family,
    tokenHash: sha256(refreshToken),
    mfa,
    ...(mfa && { mfaAt: mfaAt ?? new Date() }),
    expiresAt,
    ...meta(req),
  });
  return {
    accessToken: signAccessToken(user, { sid: family, mfa, mfaAt: mfaAt?.getTime?.() ?? mfaAt }),
    refreshToken,
    expiresAt,
    family,
  };
}

/**
 * Exchange a refresh token for a new pair. Rotation with reuse detection: presenting a token
 * that was already rotated revokes the whole family (assume theft).
 */
export async function rotateSession(rawToken, req, loadUser) {
  const fail = () => new AppError(401, 'invalid_refresh', 'Please sign in again.');
  if (!rawToken) throw fail();
  const row = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });
  if (!row || row.revokedAt || row.expiresAt < new Date()) throw fail();

  // Atomically claim the token; losing the race is indistinguishable from reuse.
  const claimed = row.usedAt
    ? null
    : await RefreshToken.findOneAndUpdate({ _id: row._id, usedAt: null }, { usedAt: new Date() });
  if (!claimed) {
    await revokeFamily(row.family);
    await audit(req, {
      actor: row.user,
      action: 'auth.refresh_reuse_detected',
      target: { kind: 'session', id: row.family },
    });
    throw fail();
  }

  const user = await loadUser(row.user);
  if (!user || user.status !== 'active') {
    await revokeFamily(row.family);
    throw fail();
  }
  return {
    user,
    ...(await issueSession(user, { mfa: row.mfa, mfaAt: row.mfaAt, family: row.family, req })),
  };
}

export const revokeFamily = (family) =>
  RefreshToken.updateMany({ family, revokedAt: null }, { revokedAt: new Date() });

/** Revoke every session of a user, optionally keeping one family (e.g. the current one). */
export const revokeAllSessions = (userId, exceptFamily) =>
  RefreshToken.updateMany(
    { user: userId, revokedAt: null, ...(exceptFamily ? { family: { $ne: exceptFamily } } : {}) },
    { revokedAt: new Date() },
  );

export const isSessionActive = (family) => RefreshToken.exists({ family, revokedAt: null });

/** Create a single-use emailed token, invalidating earlier ones of the same purpose. Returns the raw token. */
export async function createEmailToken(userId, purpose, ttlMs) {
  await EmailToken.updateMany({ user: userId, purpose, usedAt: null }, { usedAt: new Date() });
  const raw = randomToken(32);
  await EmailToken.create({
    user: userId,
    purpose,
    tokenHash: sha256(raw),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return raw;
}

/** Atomically consume a token. Returns the user id, or throws a generic invalid-link error. */
export async function consumeEmailToken(raw, purpose) {
  const row = await EmailToken.findOneAndUpdate(
    { tokenHash: sha256(raw), purpose, usedAt: null, expiresAt: { $gt: new Date() } },
    { usedAt: new Date() },
  );
  if (!row)
    throw new AppError(
      400,
      'invalid_link',
      'This link is invalid or has expired. Please request a new one.',
    );
  return row.user;
}

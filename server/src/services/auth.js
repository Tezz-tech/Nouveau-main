import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { encrypt, decrypt, randomToken, sha256 } from '../lib/crypto.js';
import { User } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { audit } from './audit.js';
import { assertCountryAllowed, registrationCountry } from './policy.js';
import {
  issueSession,
  rotateSession,
  revokeFamily,
  revokeAllSessions,
  createEmailToken,
  consumeEmailToken,
  signAccessToken,
} from './tokens.js';
import * as emails from './emails.js';

const HOUR = 3_600_000;
const invalidCreds = () =>
  new AppError(401, 'invalid_credentials', 'Email or password is incorrect.');

export const hashPassword = (pw) => argon2.hash(pw, { type: argon2.argon2id });

// Verified against when the email is unknown, so response time doesn't reveal which emails exist.
let dummyHash;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password-' + randomToken(8)));

/** @param {{name?:string,email:string,password:string,country?:string,phone?:string,referralCode?:string}} input */
export async function register(input, req) {
  const country = await registrationCountry(input.country);
  const emailName = input.email
    .split('@')[0]
    .replace(/[._+-]+/g, ' ')
    .trim();
  const referrer = input.referralCode
    ? await User.findOne({ referralCode: input.referralCode }).select('_id')
    : null;
  let user;
  try {
    user = await User.create({
      name: input.name ?? (emailName.length >= 2 ? emailName : 'Member'),
      email: input.email,
      phone: input.phone,
      country,
      passwordHash: await hashPassword(input.password),
      userType: 'trader',
      experienceMode: 'pro',
      referralCode: randomToken(6).replace(/[-_]/g, 'x').toUpperCase(),
      referredBy: referrer?._id,
      // With email paused there is no link to click, so the account is verified at sign-up.
      emailVerified: env.MAIL_MODE === 'off',
    });
  } catch (err) {
    if (err.code === 11000)
      throw new AppError(409, 'email_taken', 'An account with this email already exists.');
    throw err;
  }
  if (env.MAIL_MODE !== 'off') await sendVerification(user);
  await audit(req, {
    actor: user._id,
    action: 'auth.register',
    target: { kind: 'user', id: user._id },
  });
  const session = await issueSession(user, { req });
  return { user, ...session };
}

async function sendVerification(user) {
  const token = await createEmailToken(user._id, 'verify_email', 24 * HOUR);
  await emails.sendVerificationEmail(user.email, token);
}

export async function login({ email, password, totp, recoveryCode }, req) {
  const user = await User.findOne({ email }).select(
    '+passwordHash +twoFactor.secretEnc +twoFactor.lastStep',
  );
  if (!user) {
    await argon2.verify(await getDummyHash(), password).catch(() => {});
    await audit(req, { action: 'auth.login_failed', meta: { reason: 'unknown_email' } });
    throw invalidCreds();
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(
      423,
      'account_locked',
      'Too many failed attempts. Check your email for an unlock link, or try again later.',
    );
  }

  const passwordOk = await argon2.verify(user.passwordHash, password).catch(() => false);
  if (!passwordOk) return failLogin(user, req, 'bad_password');

  if (user.status !== 'active')
    throw new AppError(
      403,
      'account_suspended',
      'This account is suspended. Please contact support.',
    );
  // Staff are never locked out by the country list.
  if (user.role === 'user') await assertCountryAllowed(user.country);

  let mfa = false;
  if (user.twoFactor.enabled) {
    if (!totp && !recoveryCode)
      throw new AppError(
        401,
        'two_factor_required',
        'Enter the 6-digit code from your authenticator app, or a recovery code.',
      );
    if (recoveryCode) {
      if (!(await consumeRecoveryCode(user._id, recoveryCode)))
        return failLogin(user, req, 'bad_totp');
      await audit(req, {
        actor: user._id,
        action: 'auth.2fa_recovery_code_used',
        target: { kind: 'user', id: user._id },
      });
      await emails.sendSecurityNotice(
        user.email,
        'A recovery code was used',
        'One of your Nouveau recovery codes was used to sign in. If this was not you, change your password and regenerate your codes now.',
      );
    } else if (!(await consumeTotp(user, totp))) {
      return failLogin(user, req, 'bad_totp');
    }
    mfa = true;
  }

  await User.updateOne(
    { _id: user._id },
    { failedLogins: 0, $unset: { lockedUntil: 1 }, lastLoginAt: new Date() },
  );
  await audit(req, {
    actor: user._id,
    action: 'auth.login',
    target: { kind: 'user', id: user._id },
    meta: { mfa },
  });
  const session = await issueSession(user, { mfa, req });
  return { user, ...session };
}

async function failLogin(user, req, reason) {
  const updated = await User.findByIdAndUpdate(
    user._id,
    { $inc: { failedLogins: 1 } },
    { new: true },
  );
  await audit(req, {
    actor: user._id,
    action: 'auth.login_failed',
    target: { kind: 'user', id: user._id },
    meta: { reason },
  });
  if (updated.failedLogins >= env.MAX_FAILED_LOGINS) {
    await User.updateOne(
      { _id: user._id },
      { failedLogins: 0, lockedUntil: new Date(Date.now() + env.LOCKOUT_MINUTES * 60_000) },
    );
    await emails.sendUnlockEmail(user.email, await createEmailToken(user._id, 'unlock', 24 * HOUR));
    await audit(req, {
      actor: user._id,
      action: 'auth.account_locked',
      target: { kind: 'user', id: user._id },
    });
  }
  throw reason === 'bad_totp'
    ? new AppError(401, 'invalid_totp', 'That code is incorrect or already used.')
    : invalidCreds();
}

export async function refresh(rawToken, req) {
  const { user, ...session } = await rotateSession(rawToken, req, (id) => User.findById(id));
  return { user, ...session };
}

export async function logout(rawToken) {
  if (!rawToken) return;
  const row = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });
  if (row) await revokeFamily(row.family);
}

export async function verifyEmail(token, req) {
  const userId = await consumeEmailToken(token, 'verify_email');
  await User.updateOne({ _id: userId }, { emailVerified: true });
  await audit(req, {
    actor: userId,
    action: 'auth.email_verified',
    target: { kind: 'user', id: userId },
  });
}

export async function resendVerification(userId) {
  const user = await User.findById(userId);
  if (user.emailVerified)
    throw new AppError(409, 'already_verified', 'Your email is already verified.');
  if (env.MAIL_MODE === 'off') {
    await User.updateOne({ _id: userId }, { emailVerified: true });
    return;
  }
  await sendVerification(user);
}

/** Always resolves, so callers can't probe which emails are registered. */
export async function forgotPassword(email, req) {
  const user = await User.findOne({ email });
  if (!user || user.status !== 'active') return;
  await emails.sendPasswordResetEmail(
    user.email,
    await createEmailToken(user._id, 'reset_password', HOUR),
  );
  await audit(req, {
    actor: user._id,
    action: 'auth.password_reset_requested',
    target: { kind: 'user', id: user._id },
  });
}

export async function resetPassword({ token, password }, req) {
  const userId = await consumeEmailToken(token, 'reset_password');
  const user = await User.findByIdAndUpdate(
    userId,
    {
      passwordHash: await hashPassword(password),
      emailVerified: true,
      failedLogins: 0,
      $unset: { lockedUntil: 1 },
    },
    { new: true },
  );
  await revokeAllSessions(userId);
  await audit(req, {
    actor: userId,
    action: 'auth.password_reset',
    target: { kind: 'user', id: userId },
  });
  await emails.sendSecurityNotice(
    user.email,
    'Your password was changed',
    'Your Nouveau password was just reset and all devices were signed out. If this was not you, contact support immediately.',
  );
}

export async function unlock(token, req) {
  const userId = await consumeEmailToken(token, 'unlock');
  await User.updateOne({ _id: userId }, { failedLogins: 0, $unset: { lockedUntil: 1 } });
  await audit(req, {
    actor: userId,
    action: 'auth.account_unlocked',
    target: { kind: 'user', id: userId },
  });
}

export async function changePassword(userId, { currentPassword, newPassword }, currentFamily, req) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!(await argon2.verify(user.passwordHash, currentPassword).catch(() => false))) {
    throw new AppError(400, 'wrong_password', 'Your current password is incorrect.');
  }
  user.passwordHash = await hashPassword(newPassword);
  await user.save();
  await revokeAllSessions(userId, currentFamily);
  await audit(req, {
    actor: userId,
    action: 'auth.password_changed',
    target: { kind: 'user', id: userId },
  });
  await emails.sendSecurityNotice(
    user.email,
    'Your password was changed',
    'Your Nouveau password was changed and other devices were signed out. If this was not you, contact support immediately.',
  );
}

// ---------- Two-factor (TOTP) ----------

/** Verify a TOTP code against the stored secret; each time step can be used only once. */
async function consumeTotp(user, code) {
  const secret = user.twoFactor.secretEnc && decrypt(user.twoFactor.secretEnc);
  if (!secret) return false;
  const res = verifySync({ secret, token: code, epochTolerance: 30 });
  if (!res.valid) return false;
  const claimed = await User.findOneAndUpdate(
    {
      _id: user._id,
      $or: [{ 'twoFactor.lastStep': { $lt: res.timeStep } }, { 'twoFactor.lastStep': null }],
    },
    { 'twoFactor.lastStep': res.timeStep },
  );
  return !!claimed;
}

const RECOVERY_CODE_COUNT = 8;
const normalizeRecovery = (code) => code.replace(/-/g, '').toLowerCase();

/** Make a fresh set of recovery codes. Returns display codes ("xxxxx-xxxxx") and their hashes. */
function newRecoveryCodes() {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = randomBytes(10).toString('hex').slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  return {
    codes,
    stored: codes.map((c) => ({ hash: sha256(normalizeRecovery(c)) })),
  };
}

/** Atomically mark one unused recovery code as used. True if a code matched. */
async function consumeRecoveryCode(userId, code) {
  const hash = sha256(normalizeRecovery(code));
  const res = await User.updateOne(
    { _id: userId, 'twoFactor.recoveryCodes': { $elemMatch: { hash, usedAt: null } } },
    { $set: { 'twoFactor.recoveryCodes.$.usedAt': new Date() } },
  );
  return res.modifiedCount === 1;
}

/** Replace all recovery codes. Needs the password and a current TOTP code. Returns the new codes. */
export async function regenerateRecoveryCodes(userId, { password, code }, req) {
  const user = await User.findById(userId).select(
    '+passwordHash +twoFactor.secretEnc +twoFactor.lastStep',
  );
  if (!user.twoFactor.enabled)
    throw new AppError(400, '2fa_not_enabled', 'Two-factor authentication is not on.');
  if (!(await argon2.verify(user.passwordHash, password).catch(() => false)))
    throw new AppError(400, 'wrong_password', 'Your password is incorrect.');
  if (!(await consumeTotp(user, code)))
    throw new AppError(400, 'invalid_totp', 'That code is incorrect or already used.');
  const { codes, stored } = newRecoveryCodes();
  await User.updateOne({ _id: userId }, { 'twoFactor.recoveryCodes': stored });
  await audit(req, {
    actor: userId,
    action: 'auth.2fa_recovery_codes_regenerated',
    target: { kind: 'user', id: userId },
  });
  return { recoveryCodes: codes };
}

/** How many unused recovery codes remain, so the UI can nudge users to regenerate. */
export async function recoveryCodesRemaining(userId) {
  const user = await User.findById(userId).select('+twoFactor.recoveryCodes');
  return (user.twoFactor.recoveryCodes ?? []).filter((c) => !c.usedAt).length;
}

export async function setupTwoFactor(userId) {
  const user = await User.findById(userId);
  if (user.twoFactor.enabled)
    throw new AppError(409, '2fa_already_enabled', 'Two-factor authentication is already on.');
  const secret = generateSecret();
  await User.updateOne({ _id: userId }, { 'twoFactor.pendingSecretEnc': encrypt(secret) });
  const otpauthUrl = generateURI({ issuer: 'Nouveau', label: user.email, secret });
  return { secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl) };
}

export async function enableTwoFactor(userId, code, sid, req) {
  const user = await User.findById(userId).select('+twoFactor.pendingSecretEnc');
  const pending = user.twoFactor.pendingSecretEnc;
  if (!pending) throw new AppError(400, '2fa_not_started', 'Start two-factor setup first.');
  const res = verifySync({ secret: decrypt(pending), token: code, epochTolerance: 30 });
  if (!res.valid)
    throw new AppError(
      400,
      'invalid_totp',
      'That code is incorrect. Check your authenticator app and try again.',
    );
  const { codes, stored } = newRecoveryCodes();
  await User.updateOne(
    { _id: userId },
    {
      'twoFactor.enabled': true,
      'twoFactor.secretEnc': pending,
      'twoFactor.lastStep': res.timeStep,
      'twoFactor.recoveryCodes': stored,
      $unset: { 'twoFactor.pendingSecretEnc': 1 },
    },
  );
  // The current session just proved possession of the second factor.
  await RefreshToken.updateMany({ family: sid, revokedAt: null }, { mfa: true, mfaAt: new Date() });
  await revokeAllSessions(userId, sid);
  await audit(req, {
    actor: userId,
    action: 'auth.2fa_enabled',
    target: { kind: 'user', id: userId },
  });
  await emails.sendSecurityNotice(
    user.email,
    'Two-factor authentication turned on',
    'Two-factor authentication was enabled on your Nouveau account. Other devices were signed out.',
  );
  // Recovery codes are shown exactly once; only their hashes are stored.
  return { accessToken: signAccessToken(user, { sid, mfa: true }), recoveryCodes: codes };
}

export async function disableTwoFactor(userId, { password, code }, req) {
  const user = await User.findById(userId).select(
    '+passwordHash +twoFactor.secretEnc +twoFactor.lastStep',
  );
  if (!user.twoFactor.enabled)
    throw new AppError(400, '2fa_not_enabled', 'Two-factor authentication is not on.');
  if (!(await argon2.verify(user.passwordHash, password).catch(() => false))) {
    throw new AppError(400, 'wrong_password', 'Your password is incorrect.');
  }
  if (!(await consumeTotp(user, code)))
    throw new AppError(400, 'invalid_totp', 'That code is incorrect or already used.');
  await User.updateOne(
    { _id: userId },
    {
      'twoFactor.enabled': false,
      $unset: {
        'twoFactor.secretEnc': 1,
        'twoFactor.lastStep': 1,
        'twoFactor.recoveryCodes': 1,
      },
    },
  );
  await audit(req, {
    actor: userId,
    action: 'auth.2fa_disabled',
    target: { kind: 'user', id: userId },
  });
  await emails.sendSecurityNotice(
    user.email,
    'Two-factor authentication turned off',
    'Two-factor authentication was disabled on your Nouveau account. If this was not you, contact support immediately.',
  );
}

// ---------- Sessions ----------

export async function listSessions(userId, currentFamily) {
  const rows = await RefreshToken.find({
    user: userId,
    revokedAt: null,
    usedAt: null,
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 });
  return rows.map((r) => ({
    id: r.family,
    userAgent: r.userAgent,
    ip: r.ip,
    createdAt: r.createdAt,
    mfa: r.mfa,
    current: r.family === currentFamily,
  }));
}

export async function revokeSession(userId, family, req) {
  const res = await RefreshToken.updateMany(
    { user: userId, family, revokedAt: null },
    { revokedAt: new Date() },
  );
  if (!res.matchedCount) throw new AppError(404, 'not_found', 'Session not found.');
  await audit(req, {
    actor: userId,
    action: 'auth.session_revoked',
    target: { kind: 'session', id: family },
  });
}

export const revokeOtherSessions = (userId, currentFamily) =>
  revokeAllSessions(userId, currentFamily);

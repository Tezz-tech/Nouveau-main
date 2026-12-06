import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { verifyAccessToken, isSessionActive } from '../services/tokens.js';

/**
 * Require a valid access token. Also checks that the account is still active and the session
 * hasn't been revoked, so suspension and "sign out everywhere" take effect immediately.
 */
export async function authenticate(req, _res, next) {
  const header = req.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) throw new AppError(401, 'unauthenticated', 'Please sign in.');
  const claims = verifyAccessToken(header.slice(7));
  const [user, sessionOk] = await Promise.all([
    User.findById(claims.sub).select('role status emailVerified twoFactor.enabled'),
    isSessionActive(claims.sid),
  ]);
  if (!user || !sessionOk)
    throw new AppError(401, 'invalid_token', 'Your session has expired. Please sign in again.');
  if (user.status !== 'active')
    throw new AppError(403, 'account_suspended', 'This account is suspended.');
  // An admin looking at someone's account sees it but cannot change anything.
  if (claims.ro && !['GET', 'HEAD', 'OPTIONS'].includes(req.method))
    throw new AppError(403, 'read_only', 'You are viewing this account read-only.');
  req.user = {
    impersonatedBy: claims.imp,
    id: String(user._id),
    role: user.role, // read from the database, never trusted from the token
    sid: claims.sid,
    mfa: !!claims.mfa,
    mfaAt: claims.mfaAt,
    twoFactorEnabled: user.twoFactor.enabled,
    emailVerified: user.emailVerified,
  };
  next();
}

/** Allow only the listed roles. Use after `authenticate`. */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError(403, 'forbidden', 'You do not have access to this.');
    }
    next();
  };

/** True when this session entered a 2FA code within the allowed window. */
export const recentMfa = ({ mfa, mfaAt }) =>
  Boolean(mfa) && Date.now() - Number(mfaAt ?? 0) < env.ADMIN_MFA_MAX_AGE_HOURS * 3_600_000;

/** Admin routes: admin role, 2FA enabled on the account, and this session verified with 2FA. */
export const requireAdmin = [
  authenticate,
  requireRole('admin', 'super_admin'),
  (req, _res, next) => {
    if (env.ADMIN_REQUIRE_2FA === 'on' && (!req.user.twoFactorEnabled || !recentMfa(req.user))) {
      throw new AppError(
        403,
        'two_factor_required',
        'Admin access needs two-factor authentication and a sign-in with your code in the last ' +
          `${env.ADMIN_MFA_MAX_AGE_HOURS} hours. Sign in again with your code.`,
      );
    }
    next();
  },
];

export const requireVerifiedEmail = (req, _res, next) => {
  if (!req.user?.emailVerified)
    throw new AppError(403, 'email_unverified', 'Please verify your email first.');
  next();
};

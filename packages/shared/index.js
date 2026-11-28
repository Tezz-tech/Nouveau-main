import { z } from 'zod';

export const ROLES = Object.freeze(['user', 'admin', 'super_admin']);
export const USER_TYPES = Object.freeze(['trader', 'non_trader']);
export const EXPERIENCE_MODES = Object.freeze(['autopilot', 'pro']);
export const PLATFORMS = Object.freeze(['mt4', 'mt5']);
export const SUBSCRIPTION_STATUSES = Object.freeze([
  'pending_payment',
  'active',
  'past_due',
  'paused',
  'cancelled',
  'expired',
]);
export const PAUSE_REASONS = Object.freeze([
  'unpaid_fee',
  'risk_limit',
  'user',
  'admin',
  'kill_switch',
  'account_disconnected',
]);

/** Default experience mode for a signup choice. */
export const modeForUserType = (userType) => (userType === 'trader' ? 'pro' : 'autopilot');

export const userTypeSchema = z.enum(USER_TYPES);
export const experienceModeSchema = z.enum(EXPERIENCE_MODES);

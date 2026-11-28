import { env } from '../config/env.js';
import { Setting } from '../models/Setting.js';
import { audit } from './audit.js';

/** Super-admin settings and their defaults. More arrive in later phases. */
export const DEFAULTS = {
  /** Naira per US dollar, set by hand. Every NGN payment stores the rate it used. */
  usdNgnRate: env.DEFAULT_USD_NGN_RATE,
  /** Days a failed renewal stays past due before copying is paused. */
  graceDays: 3,
  /** Start renewing this many days before the period ends. */
  renewDaysBefore: 3,
  /** After the first failure, retry the saved card this many days later. */
  retryDays: [1, 2],
  /** A subscription paused for non-payment for this long is expired. */
  expireAfterPausedDays: 30,
  /** How long a checkout stays valid before it expires. */
  paymentWindowMinutes: 60,
};

export async function getSettings() {
  const rows = await Setting.find({ key: { $in: Object.keys(DEFAULTS) } });
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}

export const getSetting = async (key) => (await getSettings())[key];

/** Update settings. Every change is audited with before and after. */
export async function updateSettings(actorId, patch, req) {
  const before = await getSettings();
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULTS)) continue;
    await Setting.updateOne({ key }, { value, updatedBy: actorId }, { upsert: true });
  }
  const after = await getSettings();
  await audit(req, {
    actor: actorId,
    action: 'settings.updated',
    target: { kind: 'settings' },
    before,
    after,
  });
  return after;
}

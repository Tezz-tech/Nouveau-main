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
  /** Days from issue until a performance-fee statement is due. */
  feeDueDays: 7,
  /** Fee periods are calendar-aligned: 1 = monthly, 3 = quarterly. */
  feePeriodMonths: 1,
  /**
   * US dollars per one unit of an account currency, set by hand like the naira rate. These are
   * placeholders: a super admin should set them before the first fee run. NGN is derived from
   * usdNgnRate, and an account currency not listed here cannot be charged until it is added.
   */
  /** How long a closed trade is held back before the public site shows it, in hours. */
  publicTradesDelayHours: 24,
  /** A broker the operator recommends to people who do not have an account yet (shown in the link flow). */
  recommendedBrokerName: '',
  recommendedBrokerUrl: '',
  /** The most any bot strategy may risk per trade, as a percentage of the master account. */
  botMaxRiskPct: 1,
  /** AI: the most to spend in a calendar month (USD), after which bots run on their rules alone. */
  aiMonthlyCapUsd: 20,
  /**
   * AI prices per million tokens (USD). PLACEHOLDERS: set these from Google's pricing page for the
   * model in use. They only drive the spend estimate and the cap.
   */
  aiPriceInPerMillionUsd: 0.3,
  aiPriceOutPerMillionUsd: 2.5,
  /** Footer text with registration numbers, so it can change without a deploy. */
  regulatorText: '',
  /** Only super admins and the sign-in, health and webhook routes work while this is on. */
  maintenanceMode: false,
  /** Countries that may sign up. Empty means everyone. Enforced in Phase 8. */
  allowedCountries: [],
  /**
   * What to do with strategies above a low-tolerance customer's comfort (risk level 3 and up):
   * 'warn' shows a warning, 'hide' hides them and refuses the subscription, 'off' does nothing.
   */
  riskToleranceMode: 'warn',
  /** When true, a user must pass identity review before subscribing. */
  kycRequired: false,
  /** Predictions: the master switch, countries it is off in, and who may see them in full. */
  predictionsEnabled: true,
  predictionsBlockedCountries: [],
  predictionsIncludedWithSubscription: false,
  /** A separate monthly plan (USD cents). 0 turns the plan off. */
  predictionsMonthlyUsdCents: 1900,
  /** Pro users without access see each prediction this long after it is published. */
  predictionsPreviewDelayMinutes: 60,
  predictionsSymbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
  predictionsTimeframes: ['M15', 'H1', 'H4', 'D1'],
  fxToUsd: { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.73, AUD: 0.65, CHF: 1.12, ZAR: 0.055 },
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

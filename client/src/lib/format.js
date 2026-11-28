/** Money is held as integer minor units (kobo/cents). These helpers only format it. */
const SYMBOL = { NGN: '₦', USD: '$' };

/**
 * @param {number} minor amount in minor units
 * @param {'NGN'|'USD'} currency
 * @param {{signed?: boolean, compact?: boolean, decimals?: number}} [opts]
 */
export function formatMoney(
  minor,
  currency = 'USD',
  { signed = false, compact = false, decimals } = {},
) {
  const value = minor / 100;
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const digits = decimals ?? (compact || abs >= 1000 ? 0 : 2);
  const body = new Intl.NumberFormat('en-NG', {
    notation: compact ? 'compact' : 'standard',
    minimumFractionDigits: compact ? 0 : digits,
    maximumFractionDigits: compact ? 1 : digits,
  }).format(abs);
  return `${sign}${SYMBOL[currency] ?? (currency ? currency + ' ' : '')}${body}`;
}

/** @param {number} pct e.g. 4.2 for 4.2% */
export function formatPct(pct, { signed = false, decimals = 1 } = {}) {
  const sign = pct < 0 ? '−' : signed && pct > 0 ? '+' : '';
  return `${sign}${Math.abs(pct).toFixed(decimals)}%`;
}

export const formatCompact = (n) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

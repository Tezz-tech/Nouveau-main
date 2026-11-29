import { useQuery } from '@tanstack/react-query';
import { get } from './api.js';
import { useAuth } from '../store/auth.js';
import { formatMoney } from './format.js';

/** The signed-in person as the app sees them: profile, setup state, display currency. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => get('/me').then((d) => d.user),
    staleTime: 60_000,
  });
}

/**
 * Autopilot (plain, guided) or Pro (dense, detailed). One hook decides, and components adapt to
 * it. Pages are not duplicated per mode.
 * @returns {'autopilot'|'pro'}
 */
export function useExperienceMode() {
  const { data } = useMe();
  const fallback = useAuth((s) => s.user?.experienceMode);
  return data?.experienceMode ?? fallback ?? 'autopilot';
}

/** Money in the person's display currency. */
export function useMoney() {
  const { data } = useMe();
  const currency = data?.displayCurrency ?? 'NGN';
  return {
    currency,
    money: (minor, opts) => formatMoney(minor, currency, opts),
  };
}

/** "14 minutes ago" for the status line. */
export function timeAgo(date, now = Date.now()) {
  if (!date) return null;
  const s = Math.max(0, Math.round((now - new Date(date).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const NAMES = {
  XAUUSD: 'Gold',
  XAGUSD: 'Silver',
  EURUSD: 'Euro vs US dollar',
  GBPUSD: 'Pound vs US dollar',
  USDJPY: 'US dollar vs yen',
  USDCHF: 'US dollar vs Swiss franc',
  AUDUSD: 'Australian dollar vs US dollar',
  USDCAD: 'US dollar vs Canadian dollar',
  GBPJPY: 'Pound vs yen',
  EURJPY: 'Euro vs yen',
  NAS100: 'Nasdaq 100',
  US30: 'Dow Jones',
  BTCUSD: 'Bitcoin',
};
/** A friendly name for a symbol, falling back to the symbol itself. */
export const symbolName = (symbol) => NAMES[symbol] ?? symbol;

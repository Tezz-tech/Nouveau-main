import { useQuery } from '@tanstack/react-query';
import { MAX_RISK_LEVEL } from '@nouveau/shared/experience';
import { get } from './api.js';
import { useMe } from './me.js';

/** Settings anyone may read: footer text, the country list, how to treat bold strategies. */
export function usePublicSettings() {
  return useQuery({ queryKey: ['public'], queryFn: () => get('/public'), staleTime: 5 * 60_000 });
}

/**
 * The text of a legal document: a super admin's edited version when there is one, otherwise the
 * one that shipped with the app.
 */
export function useContent(doc, fallback) {
  const { data } = useQuery({
    queryKey: ['content', doc],
    queryFn: () => get(`/public/content/${doc}`),
    staleTime: 60_000,
  });
  return data?.markdown ?? fallback;
}

/**
 * Is this strategy bolder than the customer said they are comfortable with? What to do about it
 * ('warn', 'hide' or 'off') is the operator's setting.
 * @param {{riskLevel: number}|undefined} strategy
 */
export function useRiskFit(strategy) {
  const { data: me } = useMe();
  const { data: pub } = usePublicSettings();
  const mode = pub?.riskToleranceMode ?? 'warn';
  const result = me?.onboarding?.riskResult;
  const tooRisky = Boolean(
    strategy && result && strategy.riskLevel > (MAX_RISK_LEVEL[result] ?? 5) && mode !== 'off',
  );
  return { mode, tooRisky, hidden: tooRisky && mode === 'hide', warn: tooRisky && mode === 'warn' };
}

export const RISK_FIT_TEXT =
  'This is bolder than you said you are comfortable with. Read what a bad month looked like first, and think about starting with a calmer strategy or the Careful setting.';

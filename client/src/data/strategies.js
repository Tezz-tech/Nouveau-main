import { generateStrategies, isSampleData } from '@nouveau/shared/seed';

let cache;

/**
 * Strategy data for the marketing site. Until the API serves real strategies (Phase 3) this is
 * the synthetic sample set from the shared seed module. Generated once, on first use.
 */
export function getStrategies() {
  cache ??= generateStrategies();
  return cache;
}

export const getStrategy = (slug) => getStrategies().find((s) => s.slug === slug);

export const SAMPLE_DATA = isSampleData;

/** Reduce an equity curve to ~n points for sparklines. */
export function downsample(curve, n = 60) {
  if (curve.length <= n) return curve.map((p) => p.v);
  const step = (curve.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => curve[Math.round(i * step)].v);
}

/** Placeholder USD->NGN rate for previews. The real rate is a super-admin setting (Phase 7). */
export const PREVIEW_NGN_PER_USD = 1500;

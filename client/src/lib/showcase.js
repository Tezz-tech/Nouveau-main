import { useEffect, useState } from 'react';
import { get } from './api.js';
import { getStrategies, PREVIEW_NGN_PER_USD } from '../data/strategies.js';

/**
 * What the marketing pages show. It is the strategies' real track records from the API. Until the
 * API has a strategy with a real record (or when it cannot be reached) the built-in sample set is
 * used and `sample` is true, which turns on the "sample data" notice. The first render always uses
 * the sample set so the prerendered page and the browser agree. A plain module cache is used
 * instead of react-query so the landing page does not pay for a provider it does not otherwise need.
 */
let cache = null;
let inflight = null;
const subscribers = new Set();

function load() {
  if (cache || inflight || typeof window === 'undefined') return;
  inflight = Promise.all([
    get('/strategies/showcase').catch(() => null),
    get('/public').catch(() => null),
  ]).then(([showcase, pub]) => {
    cache = { strategies: showcase?.strategies ?? [], rate: pub?.usdNgnRate };
    subscribers.forEach((fn) => fn());
  });
}

/** For tests: forget what was loaded. */
export const resetShowcase = () => {
  cache = null;
  inflight = null;
};

export function useShowcase() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    subscribers.add(fn);
    load();
    return () => subscribers.delete(fn);
  }, []);
  const ngnPerUsd = cache?.rate || PREVIEW_NGN_PER_USD;
  if (cache?.strategies.length)
    return {
      strategies: cache.strategies,
      sample: cache.strategies.some((s) => s.sample),
      ngnPerUsd,
    };
  return { strategies: getStrategies(), sample: true, ngnPerUsd };
}

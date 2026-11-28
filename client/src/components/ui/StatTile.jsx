import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

/** Eased count-up from 0 to `value`. Jumps straight to the final value for reduced motion. */
export function useCountUp(value, durationMs = 900) {
  const reduce = useReducedMotion();
  const [n, setN] = useState(reduce ? value : 0);
  useEffect(() => {
    if (reduce) {
      setN(value);
      return undefined;
    }
    let raf;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / durationMs);
      setN(value * (1 - (1 - t) ** 3)); // easeOutCubic
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, reduce]);
  return n;
}

/**
 * Key-number tile. `format` turns the animated number into text (so money, % etc. all work).
 * @param {{label: string, value: number, format?: (n: number) => string, hint?: import('react').ReactNode, children?: import('react').ReactNode}} props
 */
export default function StatTile({ label, value, format = String, hint, children }) {
  const n = useCountUp(value);
  return (
    <div className="rounded-lg border border-navy-700 bg-navy-900 p-6">
      <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
      <p className="mt-2 font-display text-4xl tabular-nums text-ink-100">{format(n)}</p>
      {hint && <p className="mt-2 text-sm text-ink-400">{hint}</p>}
      {children}
    </div>
  );
}

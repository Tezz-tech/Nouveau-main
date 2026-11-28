import { lazy, Suspense, useEffect } from 'react';
import Hero from '../components/marketing/Hero.jsx';
import Deferred from '../components/ui/Deferred.jsx';

const loadBelowFold = () => import('../components/marketing/BelowFold.jsx');
const loadTicker = () => import('../components/marketing/TradeTicker.jsx');

// Everything under the hero is a separate chunk. It is downloaded while the browser is idle
// (so scrolling feels instant) but only rendered as the visitor approaches it, which keeps the
// first paint cheap on mid-range phones.
const BelowFold = lazy(loadBelowFold);
const TradeTicker = lazy(loadTicker);

export default function Landing() {
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 1500));
    const id = idle(() => {
      loadTicker();
      loadBelowFold();
    });
    return () => (window.cancelIdleCallback ?? clearTimeout)(id);
  }, []);

  return (
    <>
      <Hero />
      <Deferred minHeight={90} margin="300px">
        <Suspense fallback={<div style={{ minHeight: 90 }} />}>
          <TradeTicker />
        </Suspense>
      </Deferred>
      <Deferred minHeight={1400} margin="300px">
        <Suspense fallback={<div style={{ minHeight: 1400 }} />}>
          <BelowFold />
        </Suspense>
      </Deferred>
    </>
  );
}

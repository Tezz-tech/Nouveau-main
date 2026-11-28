import { LazyMotion, MotionConfig } from 'framer-motion';

const loadFeatures = () => import('framer-motion').then((mod) => mod.domAnimation);

/**
 * Animation engine for components that need it (scroll reveals, cross-fades). It lives in lazy
 * chunks only, so it is never part of the first bundle. Reduced motion is honoured here.
 */
export default function MotionProvider({ children }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadFeatures}>{children}</LazyMotion>
    </MotionConfig>
  );
}

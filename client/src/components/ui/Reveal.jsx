import { m } from 'framer-motion';
import MotionProvider from './MotionProvider.jsx';

/** Fade-and-rise on first scroll into view. Transform and opacity only; honours reduced motion via MotionConfig. */
export default function Reveal({ children, delay = 0, y = 16, className = '', as = 'div' }) {
  const Tag = m[as];
  return (
    <MotionProvider>
      <Tag
        className={className}
        initial={{ opacity: 0, y }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-60px' }}
        transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </Tag>
    </MotionProvider>
  );
}

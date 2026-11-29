import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';

/**
 * First-visit guided tour: dims the page, lights up one element at a time and explains it.
 * A step names its target with a `data-tour` attribute; steps whose target is not on screen are
 * skipped. Escape or "Skip" ends it, and `onDone` fires either way so it is only shown once.
 * @param {{steps: {target: string, title: string, text: string}[], onDone: () => void}} props
 */
export default function Tour({ steps, onDone }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const card = useRef(null);

  const present = steps.filter((s) => document.querySelector(`[data-tour="${s.target}"]`));
  const step = present[i];

  const measure = useCallback(() => {
    const el = step && document.querySelector(`[data-tour="${step.target}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
  }, [step]);

  useLayoutEffect(() => {
    if (!step) return undefined;
    document
      .querySelector(`[data-tour="${step.target}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'auto' });
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step, measure]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onDone();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onDone]);
  useEffect(() => {
    card.current?.focus();
  }, [i]);
  useEffect(() => {
    if (!present.length) onDone();
  }, [present.length, onDone]);

  if (!step || !rect) return null;
  const pad = 8;
  const below = rect.top + rect.height + 200 < window.innerHeight;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Quick tour">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed rounded-xl ring-2 ring-gold-500"
        style={{
          top: rect.top - pad,
          left: rect.left - pad,
          width: rect.width + pad * 2,
          height: rect.height + pad * 2,
          boxShadow: '0 0 0 9999px rgba(5, 11, 26, 0.78)',
        }}
      />
      <div
        ref={card}
        tabIndex={-1}
        className="fixed left-1/2 w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-navy-700 bg-navy-900 p-5 shadow-xl focus:outline-none"
        style={
          below
            ? { top: Math.min(rect.top + rect.height + pad + 12, window.innerHeight - 220) }
            : { top: Math.max(16, rect.top - pad - 12 - 180) }
        }
      >
        <p className="text-xs text-ink-400">
          {i + 1} of {present.length}
        </p>
        <h2 className="mt-1 font-display text-xl text-ink-100">{step.title}</h2>
        <p className="mt-2 text-sm text-ink-400">{step.text}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <Button size="sm" variant="ghost" onClick={onDone}>
            Skip
          </Button>
          <div className="flex gap-2">
            {i > 0 && (
              <Button size="sm" variant="secondary" onClick={() => setI(i - 1)}>
                Back
              </Button>
            )}
            <Button size="sm" onClick={() => (i + 1 >= present.length ? onDone() : setI(i + 1))}>
              {i + 1 >= present.length ? 'Done' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

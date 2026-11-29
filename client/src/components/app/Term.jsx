import { useEffect, useId, useRef, useState } from 'react';
import { GLOSSARY } from '../../content/glossary.js';
import { useExperienceMode } from '../../lib/me.js';

/**
 * A term that explains itself. In Autopilot it is a tap-to-explain button; in Pro it is just the
 * word, because people who trade already know it. Works with touch, keyboard and hover.
 * @param {{id: keyof typeof GLOSSARY, children?: import('react').ReactNode}} props
 */
export default function Term({ id, children }) {
  const mode = useExperienceMode();
  const def = GLOSSARY[id];
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const tipId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const label = children ?? def?.label ?? id;
  if (mode !== 'autopilot' || !def) return <>{label}</>;
  return (
    <span ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        className="cursor-help underline decoration-gold-500/70 decoration-dotted underline-offset-4"
      >
        {label}
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-2 w-64 rounded-lg border border-navy-700 bg-navy-800 p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-ink-100 shadow-lg"
        >
          <strong className="block text-gold-400">{def.label}</strong>
          {def.text}
        </span>
      )}
    </span>
  );
}

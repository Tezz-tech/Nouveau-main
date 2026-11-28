import { useEffect, useRef, useState } from 'react';

/**
 * Mounts its children only when the placeholder is within `margin` of the viewport.
 * Keeps below-the-fold sections out of the first render, which matters on mid-range phones.
 * The placeholder reserves `minHeight` so the page does not jump when content arrives.
 */
export default function Deferred({ children, minHeight = 800, margin = '900px' }) {
  const ref = useRef(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (show) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setShow(true); // very old browsers: just render it
      return undefined;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShow(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [show, margin]);

  return (
    <div ref={ref} style={show ? undefined : { minHeight }}>
      {show && children}
    </div>
  );
}

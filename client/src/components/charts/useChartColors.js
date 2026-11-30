import { useMemo } from 'react';
import { useTheme } from '../../store/theme.js';

/** Read theme tokens as concrete colours (lightweight-charts can't use CSS variables). Recomputes on theme change. */
export function useChartColors() {
  const theme = useTheme((s) => s.theme);
  return useMemo(() => {
    void theme;
    const css = getComputedStyle(document.documentElement);
    const rgb = (name, a = 1) =>
      `rgb(${css.getPropertyValue(`--${name}`).trim().replace(/ /g, ' ')} / ${a})`;
    return {
      text: rgb('ink-400'),
      grid: rgb('navy-700', 0.6),
      gold: rgb('gold-500'),
      goldFade: rgb('gold-500', 0.18),
      goldClear: rgb('gold-500', 0),
      loss: rgb('loss'),
      profit: rgb('profit'),
      ink: rgb('ink-100'),
      lossFade: rgb('loss', 0.22),
      lossClear: rgb('loss', 0),
    };
  }, [theme]);
}

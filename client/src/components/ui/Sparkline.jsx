import { useId } from 'react';

/**
 * Tiny equity line. With `draw`, the line is revealed left to right once by sliding a cover
 * away. Only a transform animates, so it never forces repaints on the main thread, and the global
 * reduced-motion rule collapses it.
 * @param {{points: number[], width?: number, height?: number, tone?: 'profit'|'loss'|'gold', draw?: boolean, label?: string}} props
 */
export default function Sparkline({
  points,
  width = 120,
  height = 40,
  tone = 'profit',
  draw = false,
  label,
}) {
  const id = useId();
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const pad = 2;
  const xy = points.map((p, i) => [
    pad + (i / (points.length - 1)) * (width - pad * 2),
    pad + (1 - (p - min) / span) * (height - pad * 2),
  ]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${xy.at(-1)[0].toFixed(1)} ${height} L${xy[0][0].toFixed(1)} ${height} Z`;
  const color = tone === 'gold' ? 'rgb(var(--gold-500))' : `rgb(var(--${tone}))`;

  return (
    <div className="relative overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="none"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.22" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${id})`} />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {draw && <span aria-hidden="true" className="nv-cover absolute inset-0 bg-navy-900" />}
    </div>
  );
}

/**
 * Line illustrations: 1.5px strokes, no fills, navy-toned outlines with gold used for the one
 * element that matters in each picture. They inherit `currentColor` for the outline.
 */
const svg = (children, label) => (
  <svg
    viewBox="0 0 240 180"
    fill="none"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-auto w-full text-ink-400"
    role={label ? 'img' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  >
    {children}
  </svg>
);
const line = 'stroke-current';
const gold = 'stroke-gold-500';

/** "I want Nouveau to trade for me": a shield holding a steady rising line. */
export const AutopilotIllustration = ({ label }) =>
  svg(
    <>
      <path className={line} d="M120 18l62 22v44c0 40-26 68-62 82-36-14-62-42-62-82V40l62-22z" />
      <path
        className={line}
        d="M120 32l48 17v35c0 31-20 53-48 65-28-12-48-34-48-65V49l48-17z"
        opacity=".45"
      />
      <path className={gold} strokeWidth="2" d="M86 108l22-22 14 12 30-36" />
      <path className={gold} strokeWidth="2" d="M142 62h10v10" />
      <circle className={line} cx="36" cy="150" r="3" />
      <circle className={line} cx="208" cy="40" r="3" />
      <path className={line} d="M28 60h14M35 53v14" opacity=".5" />
      <path className={line} d="M196 128h14M203 121v14" opacity=".5" />
    </>,
    label,
  );

/** "I trade myself": candlesticks with a crosshair on the level that matters. */
export const ProIllustration = ({ label }) =>
  svg(
    <>
      <path className={line} d="M28 150h188M28 20v130" opacity=".5" />
      {[
        [56, 100, 128, 84, 140],
        [88, 84, 112, 70, 124],
        [120, 66, 96, 52, 106],
        [152, 54, 78, 40, 90],
        [184, 70, 92, 58, 100],
      ].map(([x, top, bottom, wickTop, wickBottom], i) => (
        <g key={x}>
          <path className={line} d={`M${x} ${wickTop}v${wickBottom - wickTop}`} />
          <rect
            className={i === 3 ? gold : line}
            x={x - 7}
            y={top}
            width="14"
            height={bottom - top}
            rx="2"
          />
        </g>
      ))}
      <path className={gold} strokeDasharray="4 5" d="M28 60h188" />
      <path className={gold} strokeDasharray="4 5" d="M152 20v130" opacity=".6" />
      <circle className={gold} cx="152" cy="60" r="5" />
    </>,
    label,
  );

/** Step 1: connect your own broker account. */
export const StepLinkIllustration = () =>
  svg(
    <>
      <rect className={line} x="20" y="60" width="78" height="60" rx="8" />
      <path className={line} d="M34 82h50M34 98h30" opacity=".6" />
      <rect className={line} x="142" y="60" width="78" height="60" rx="8" />
      <circle className={gold} cx="181" cy="90" r="14" />
      <path className={gold} d="M175 90l4 4 8-9" />
      <path className={gold} strokeDasharray="3 5" d="M98 90h44" />
      <text x="59" y="146" textAnchor="middle" className="fill-current text-[11px]" stroke="none">
        Your broker
      </text>
      <text x="181" y="146" textAnchor="middle" className="fill-current text-[11px]" stroke="none">
        Nouveau
      </text>
    </>,
  );

/** Step 2: choose a strategy that fits your risk. */
export const StepChooseIllustration = () =>
  svg(
    <>
      {[28, 88, 148].map((x, i) => (
        <g key={x}>
          <rect
            className={i === 1 ? gold : line}
            x={x}
            y={i === 1 ? 36 : 48}
            width="64"
            height={i === 1 ? 108 : 84}
            rx="8"
          />
          <path
            className={i === 1 ? gold : line}
            d={`M${x + 12} ${i === 1 ? 100 : 100}l12-10 10 6 16-18`}
            opacity={i === 1 ? 1 : 0.6}
          />
          <path className={line} d={`M${x + 12} ${i === 1 ? 62 : 70}h28`} opacity=".6" />
        </g>
      ))}
    </>,
  );

/** Step 3: the strategy trades, you stay in control. */
export const StepTradeIllustration = () =>
  svg(
    <>
      <path className={line} d="M24 150h192M24 24v126" opacity=".5" />
      <path className={gold} strokeWidth="2" d="M32 128l36-22 28 14 36-44 28 18 44-46" />
      <circle className={gold} cx="204" cy="48" r="4" />
      <rect className={line} x="150" y="112" width="62" height="28" rx="14" />
      <circle className={gold} cx="166" cy="126" r="4" />
      <path className={line} d="M178 126h22" opacity=".6" />
    </>,
  );

/** Your funds stay in your broker; Nouveau only places copied trades. */
export const TrustDiagram = () =>
  svg(
    <>
      <circle className={line} cx="36" cy="90" r="22" />
      <path className={line} d="M28 98c0-6 4-10 8-10s8 4 8 10M36 84a4 4 0 100-.1" />
      <rect className={gold} x="92" y="54" width="68" height="72" rx="10" />
      <path className={gold} d="M108 100h36M108 86h36" opacity=".7" />
      <circle className={gold} cx="126" cy="72" r="5" />
      <path className={line} d="M58 90h34" />
      <rect className={line} x="188" y="62" width="48" height="56" rx="8" />
      <path className={line} d="M200 84h24M200 96h16" opacity=".6" />
      <path className={line} strokeDasharray="3 5" d="M188 90h-28" />
      <path className={line} d="M168 85l-8 5 8 5" />
      <text x="36" y="136" textAnchor="middle" className="fill-current text-[10px]" stroke="none">
        You
      </text>
      <text x="126" y="146" textAnchor="middle" className="fill-current text-[10px]" stroke="none">
        Your broker
      </text>
      <text x="212" y="136" textAnchor="middle" className="fill-current text-[10px]" stroke="none">
        Nouveau
      </text>
      <text x="126" y="40" textAnchor="middle" className="fill-current text-[10px]" stroke="none">
        Your money stays here
      </text>
    </>,
    'Diagram: you hold an account at your own broker. Nouveau sends copied trades to it but never holds your money.',
  );

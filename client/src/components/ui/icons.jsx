/**
 * Nouveau icon set: 24px grid, 1.5px stroke, round caps, no fills. One visual voice so icons
 * never look like a mixed bag from different libraries.
 */
const base = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const make = (paths) =>
  function Icon({ size = 20, ...props }) {
    return (
      <svg {...base} width={size} height={size} {...props}>
        {paths}
      </svg>
    );
  };

export const ArrowUp = make(<path d="M12 19V5M6 11l6-6 6 6" />);
export const ArrowDown = make(<path d="M12 5v14M6 13l6 6 6-6" />);
export const Shield = make(
  <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3zM9 12l2 2 4-4" />,
);
export const Link = make(
  <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1" />,
);
export const Pulse = make(<path d="M3 12h4l2.5-6 4 12 2.5-6H21" />);
export const Pause = make(<path d="M9 5v14M15 5v14" />);
export const Info = make(<path d="M12 11v5M12 8h.01M12 21a9 9 0 100-18 9 9 0 000 18z" />);
export const Sun = make(
  <path d="M12 16a4 4 0 100-8 4 4 0 000 8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />,
);
export const Moon = make(<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />);

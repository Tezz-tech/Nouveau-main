/** WCAG 2.x relative luminance and contrast ratio for [r, g, b] (0-255) colours. */
const channel = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const luminance = ([r, g, b]) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** "200 154 76" -> [200, 154, 76] */
export const parseChannels = (s) => s.trim().split(/\s+/).map(Number);

export const AA_TEXT = 4.5;
export const AA_LARGE = 3;

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contrastRatio, parseChannels, AA_TEXT } from '../lib/contrast.js';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

/** Read `--name: r g b;` declarations from the block that starts with `selector`. */
function readBlock(selector) {
  const start = css.indexOf(selector);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  const vars = {};
  for (const m of body.matchAll(/--([\w-]+):\s*(\d+ \d+ \d+);/g)) vars[m[1]] = parseChannels(m[2]);
  return vars;
}

const dark = readBlock(':root {');
const light = { ...dark, ...readBlock(":root[data-theme='light']") };

// Every text/background pair the UI is allowed to use must meet WCAG AA (4.5:1) in both themes.
const SURFACES = ['navy-950', 'navy-900', 'navy-800'];
const TEXT = ['ink-100', 'ink-400', 'gold-500', 'gold-400', 'profit', 'loss'];

describe.each([
  ['dark', dark],
  ['light', light],
])('%s theme contrast (WCAG AA)', (_name, t) => {
  for (const fg of TEXT) {
    for (const bg of SURFACES) {
      it(`${fg} on ${bg}`, () => {
        expect(contrastRatio(t[fg], t[bg])).toBeGreaterThanOrEqual(AA_TEXT);
      });
    }
  }

  it('on-gold text on the gold fill (primary buttons)', () => {
    expect(contrastRatio(t['on-gold'], t['gold-fill'])).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('./index.css', import.meta.url)), 'utf8');
const tokens = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

/** Return the body of the first `@media (prefers-reduced-motion: reduce)` block in `source`. */
function reducedBlocks(source) {
  const blocks = [];
  let i = source.indexOf('@media (prefers-reduced-motion: reduce)');
  while (i !== -1) {
    let depth = 0;
    let j = source.indexOf('{', i);
    const start = j;
    for (; j < source.length; j++) {
      if (source[j] === '{') depth++;
      if (source[j] === '}' && --depth === 0) break;
    }
    blocks.push(source.slice(start, j + 1));
    i = source.indexOf('@media (prefers-reduced-motion: reduce)', j);
  }
  return blocks.join('\n');
}

describe('reduced motion', () => {
  const reduced = reducedBlocks(css);

  it('collapses every animation and transition for users who ask for less motion', () => {
    expect(reduced).toMatch(/animation-duration:\s*1ms\s*!important/);
    expect(reduced).toMatch(/transition-duration:\s*1ms\s*!important/);
    expect(reduced).toMatch(/animation-iteration-count:\s*1\s*!important/);
  });

  it('stops the ticker instead of letting it jump to its end state', () => {
    expect(reduced).toMatch(/\.nv-marquee[\s\S]*animation:\s*none/);
  });

  it('shortens the duration tokens too', () => {
    expect(reducedBlocks(tokens)).toMatch(/--dur-base:\s*1ms/);
  });

  it('keeps entrance animations to transform and opacity (nothing that repaints per frame)', () => {
    const keyframes = [...css.matchAll(/@keyframes\s+nv-[\w-]+\s*\{[\s\S]*?\n {2}\}/g)].map(
      (m) => m[0],
    );
    expect(keyframes.length).toBeGreaterThan(3);
    for (const k of keyframes) {
      expect(k).not.toMatch(/stroke-dash|clip-path|\bwidth:|\bheight:|\btop:|\bleft:/);
    }
  });
});

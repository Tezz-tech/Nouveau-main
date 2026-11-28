// Samples the brand gold from the logo pixels and prints a calibrated gold scale.
// Usage: npm run brand:palette
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = path.join(root, 'client/src/assets/brand/logo-mark.png');

const { data, info } = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

// Collect opaque, saturated, mid-bright pixels (the gold body, not highlights/shadows/edges).
const px = [];
for (let i = 0; i < data.length; i += info.channels) {
  const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  if (a > 250 && sat > 0.35 && max > 120) px.push([r, g, b]);
}
if (!px.length) throw new Error('No gold pixels found');

const med = (i) => {
  const v = px.map((p) => p[i]).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
};
const [r, g, b] = [med(0), med(1), med(2)];
const hex = (r, g, b) =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
const mix = (c, t, k) => c.map((v, i) => v + (t[i] - v) * k);

const base = [r, g, b];
console.log(`Sampled ${px.length} gold pixels. Median gold: ${hex(r, g, b)}`);
const scale = {
  '--gold-700': hex(...mix(base, [0, 0, 0], 0.45)),
  '--gold-600': hex(...mix(base, [0, 0, 0], 0.22)),
  '--gold-500': hex(...base),
  '--gold-400': hex(...mix(base, [255, 255, 255], 0.22)),
  '--gold-300': hex(...mix(base, [255, 255, 255], 0.45)),
  '--gold-200': hex(...mix(base, [255, 255, 255], 0.7)),
};
for (const [k, v] of Object.entries(scale)) console.log(`${k}: ${v};`);

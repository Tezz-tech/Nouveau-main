// Generates favicon + PWA icons from the logo mark. Usage: node scripts/make-icons.mjs
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'client/src/assets/brand/logo-mark.png');
const out = path.join(root, 'client/public');
await fs.mkdir(out, { recursive: true });

const NAVY = { r: 5, g: 11, b: 26, alpha: 1 };

// Transparent favicon at tight crop.
await sharp(src)
  .trim()
  .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toFile(path.join(out, 'favicon.png'));

// PWA icons on navy. Maskable icons need ~20% safe-zone padding.
for (const [size, name, pad] of [
  [192, 'icon-192.png', 0.14],
  [512, 'icon-512.png', 0.14],
  [512, 'icon-maskable-512.png', 0.26],
]) {
  const inner = Math.round(size * (1 - pad * 2));
  const mark = await sharp(src)
    .trim()
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: NAVY } })
    .composite([{ input: mark, gravity: 'centre' }])
    .png()
    .toFile(path.join(out, name));
}
console.log('Icons written to client/public');

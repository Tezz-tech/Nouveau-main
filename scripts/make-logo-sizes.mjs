// Small web-optimised logo for in-page use (the 70 KB original is only a source for icons).
import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'client/src/assets/brand');
const out = await sharp(path.join(dir, 'logo-mark.png'))
  .trim()
  .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .webp({ quality: 88, alphaQuality: 100 })
  .toFile(path.join(dir, 'logo-mark-128.webp'));
console.log(`logo-mark-128.webp ${(out.size / 1024).toFixed(1)} KB`);

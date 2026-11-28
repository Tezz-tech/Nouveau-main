// Fails if client source contains marketing phrases we must never use (see spec section 10).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/src');
const BANNED = [/guaranteed/i, /risk[- ]free/i, /passive income/i];
const EXT = new Set(['.js', '.jsx', '.md', '.html', '.json']);

const hits = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (EXT.has(path.extname(entry.name))) {
      fs.readFileSync(full, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const re of BANNED)
            if (re.test(line) && !line.includes('banned-ok'))
              hits.push(`${path.relative(root, full)}:${i + 1}: ${line.trim()}`);
        });
    }
  }
})(root);

if (hits.length) {
  console.error('Banned marketing phrases found:\n' + hits.join('\n'));
  process.exit(1);
}
console.log('No banned phrases found.');

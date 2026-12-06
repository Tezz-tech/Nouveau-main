import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dist = fileURLToPath(new URL('../../../client/dist', import.meta.url));

/**
 * Serves the built website from the API process, for hosts that run one server (Render's free plan).
 * Everything under /api is left alone. Hashed assets are cached for a year, pages are never cached,
 * and any other path falls back to index.html so deep links work. The prerendered landing page needs
 * inline styles and scripts, so it gets the same protective headers as on Vercel instead of the API's
 * strict content policy.
 */
export function clientSite() {
  const r = express.Router();
  if (!existsSync(path.join(dist, 'index.html'))) return null;
  r.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next('router');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  r.use(
    express.static(dist, {
      index: 'index.html',
      setHeaders: (res, file) => {
        res.setHeader(
          'Cache-Control',
          file.includes(`${path.sep}assets${path.sep}`)
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
        );
      },
    }),
  );
  r.use((req, res, next) => {
    if (req.method !== 'GET' || !req.accepts('html')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
  return r;
}

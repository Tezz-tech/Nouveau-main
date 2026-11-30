/* Nouveau service worker: makes the app installable and keeps its shell available offline.
 *
 * What it does and does not do:
 *  - It never touches the API, sockets, or anything that is not a plain GET from this site, so no
 *    account data, token or payment response is ever stored.
 *  - Built files (/assets/*, fonts, icons) have content-hashed names that never change, so they are
 *    served from the cache first and fetched once.
 *  - Pages try the network first. If the network is down, the saved app shell is shown and the app
 *    itself says it is offline.
 */
const CACHE = 'nouveau-shell-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (url) => /^\/(assets\/|fonts\/|icon-|favicon)/.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/')));
    return;
  }
  if (isStatic(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            // Only keep good, shareable responses.
            if (res.ok && !/no-store/.test(res.headers.get('cache-control') ?? ''))
              caches.open(CACHE).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
  }
});

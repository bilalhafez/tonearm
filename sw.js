// Keeps a copy of the app itself so it opens without a connection. Songs are
// not in here; they are in the database (see db.js).
const CACHE = 'tonearm-app';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'db.js', 'library.js', 'player.js', 'sync.js', 'tags.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), stored = await cache.match(e.request, { ignoreSearch: true });
    // Newest version when online, stored copy when offline or slow.
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await cache.put(e.request, r.clone()); return r; });
    if (!stored) return fresh;
    return Promise.race([fresh.catch(() => stored), new Promise(done => setTimeout(done, 2500, stored))]).then(r => (r.ok ? r : stored));
  })());
});

/**
 * Offline cache, so a second visit starts at once and works without a connection.
 *
 * The build writes the list of its own files into __FILES__ (vite.config.ts). Their
 * names contain a hash of the content, so a cached one is never out of date. The page
 * itself always comes from the network when there is one, so a new release shows up on
 * the next visit. Requests to other servers, like the backend, are not touched.
 */
const FILES = __FILES__;
const CACHE = 'scr-files';
const PAGE = new URL('./', self.registration.scope).href;
const urls = FILES.map((file) => new URL(file, PAGE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const missing = [];
      for (const url of urls) if (!(await cache.match(url, { ignoreVary: true }))) missing.push(url);
      // The page has usually loaded these a moment ago, so most come from the browser's own cache.
      await Promise.all(missing.map((url) => cache.add(url)));
      // Last, so that the saved page never needs a file that is not here yet.
      await cache.add(new Request(PAGE, { cache: 'no-cache' }));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const { url } of await cache.keys()) if (url !== PAGE && !urls.includes(url)) await cache.delete(url);
      await self.clients.claim();
    })(),
  );
});

async function page() {
  try {
    return await fetch(PAGE, { cache: 'no-cache' });
  } catch (error) {
    const saved = await caches.match(PAGE, { ignoreVary: true });
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = request.url.split('#')[0];
  if (request.mode === 'navigate' && url.split('?')[0] === PAGE) event.respondWith(page());
  else if (urls.includes(url)) event.respondWith(caches.match(url, { ignoreVary: true }).then((saved) => saved ?? fetch(request)));
});
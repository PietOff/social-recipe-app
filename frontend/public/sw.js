/*
 * Offline support for ChefSocial.
 *
 * - The app page: from the network, and from the last copy when there is no
 *   connection or it takes longer than 4 seconds.
 * - Scripts, styles and fonts: from the cache; their names change per release.
 * - Recipe photos: from the cache once seen; a video's cover does not change.
 *   YouTube's come from another host, so those are tried online first.
 *
 * Everything else (the backend, Firestore, sign-in) is left alone.
 */
const APP = 'chefsocial-app-v1';
const PHOTOS = 'chefsocial-photos-v2';
const MAX_PHOTOS = 500;
const PAGE_TIMEOUT_MS = 4000;

/** Stores the page with the scripts and styles it names, and drops those of
 *  earlier releases. All or nothing: a page without its scripts is no use. */
async function storePage(response) {
  const html = await response.clone().text();
  const assets = [...new Set(html.match(/\/_next\/static\/[^"'\\\s<>)]+?\.(?:js|css|woff2)/g) || [])];
  const cache = await caches.open(APP);
  const missing = [];
  for (const asset of assets) if (!(await cache.match(asset))) missing.push(asset);
  await cache.addAll(missing);
  await cache.put('/', response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (/\.(js|css)$/.test(pathname) && !assets.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch('/', { cache: 'no-cache' });
    if (!response.ok || response.redirected) throw new Error('App page unavailable');
    await storePage(response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== APP && name !== PHOTOS) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function page(event) {
  const cached = await caches.match('/', { cacheName: APP });
  const fresh = fetch(event.request).then(response => {
    if (response.ok && !response.redirected) event.waitUntil(storePage(response.clone()).catch(() => {}));
    return response;
  });
  if (!cached) return fresh;
  // Keeps the worker alive so a slow page is still stored for next time.
  event.waitUntil(fresh.catch(() => {}));
  const slow = new Promise(resolve => setTimeout(() => resolve(cached), PAGE_TIMEOUT_MS));
  return Promise.race([fresh, slow]).catch(() => cached);
}

async function asset(request) {
  const cache = await caches.open(APP);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function photo(event) {
  const cache = await caches.open(PHOTOS);
  const known = await cache.match(event.request);
  if (known && known.ok) return known;
  try {
    const response = await fetch(event.request);
    // Photos come from another host, so the status cannot be read (opaque).
    if (response.ok || response.type === 'opaque') {
      const copy = response.clone();
      event.waitUntil((async () => {
        await cache.put(event.request, copy);
        const keys = await cache.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - MAX_PHOTOS))) await cache.delete(old);
      })().catch(() => {}));
    }
    return response;
  } catch (e) {
    if (known) return known;
    throw e;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === '/') event.respondWith(page(event));
  } else if (url.pathname.startsWith('/_next/static/') || /^\/(icon-\d+\.png|manifest\.json|meals\/[a-z]+\.webp)$/.test(url.pathname)) {
    event.respondWith(asset(request));
  } else if (url.pathname === '/api/thumbnail') {
    event.respondWith(photo(event));
  }
});

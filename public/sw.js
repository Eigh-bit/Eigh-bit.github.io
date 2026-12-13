// Keeps the bookshelf covers on this device, so the shelf opens without a
// blank. Only requests under media/shelf/ are handled; pages, scripts and
// everything else go straight to the network as before.
//
// - Grid thumbs (media/shelf/thumbs/*.webp?v=…) are versioned by content
//   (scripts/shelf-covers.mjs), so a cached copy is always right: cache first.
// - Full covers keep their name when replaced: serve the cached copy and
//   refresh it in the background.
// - On a "warm-covers" message from a page, fetch every thumb in
//   thumbs/list.json that is not cached yet, and drop ones no longer listed.
//   The warm-up is background work: two at a time, low priority, and it
//   holds off while a page is loading, so it never slows a page change.

const CACHE = 'shelf-covers-v1';
const scope = new URL(self.registration.scope);
const coversPath = `${scope.pathname}media/shelf/`;
const thumbsPath = `${coversPath}thumbs/`;
const listUrl = new URL(`${thumbsPath}list.json`, scope.origin).href;

// While a page or its covers are loading, the warm-up waits.
let quietUntil = 0;
const hush = (ms) => { quietUntil = Math.max(quietUntil, Date.now() + ms); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('shelf-covers-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

const store = async (cache, request, response) => {
  if (!response.ok || response.type === 'opaque') return;
  try {
    await cache.put(request, response);
  } catch {
    // Out of space: the cover still shows, it just is not kept.
  }
};

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  hush(3000);
  const response = await fetch(request);
  await store(cache, request, response.clone());
  return response;
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(event.request);
  const fresh = fetch(event.request).then(async (response) => {
    await store(cache, event.request, response.clone());
    return response;
  });
  if (!hit) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return hit;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate') hush(8000);
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(coversPath) || !url.pathname.endsWith('.webp')) return;
  const versioned = url.pathname.startsWith(thumbsPath) && url.searchParams.has('v');
  event.respondWith(versioned ? cacheFirst(request) : staleWhileRevalidate(event));
});

let warming = null;

async function warm() {
  const response = await fetch(listUrl, { cache: 'no-cache' });
  if (!response.ok) return;
  const wanted = (await response.json()).map((entry) => new URL(entry, listUrl).href);
  const keep = new Set(wanted);
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.startsWith(thumbsPath) && !keep.has(request.url)) await cache.delete(request);
  }
  const missing = [];
  for (const href of wanted) if (!(await cache.match(href))) missing.push(href);
  // Two at a time, in shelf order, so the first pages are ready first.
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let href = missing.shift(); href; href = missing.shift()) {
      while (Date.now() < quietUntil) await sleep(500);
      try {
        await store(cache, href, await fetch(href, { priority: 'low' }));
      } catch {
        // Offline or blocked: try again on a later visit.
      }
    }
  }));
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'warm-covers') return;
  warming ??= warm().catch(() => {}).finally(() => { warming = null; });
  event.waitUntil(warming);
});

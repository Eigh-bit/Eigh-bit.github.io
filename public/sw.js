// Keeps this site on the device, so moving between pages and opening the
// bookshelf never wait on the network (GitHub Pages can take seconds per
// request from far away, and only lets browsers cache for ten minutes).
//
// - Pages: shown from the cache at once, refreshed in the background for the
//   next visit. A reload asks the network first.
// - Hashed build files (_astro/…) never change: cache first.
// - Other styles, scripts, fonts and images: from the cache, refreshed in
//   the background when the copy is over ten minutes old.
// - Bookshelf grid thumbs (media/shelf/thumbs/*.webp?v=…) are versioned by
//   content (scripts/shelf-covers.mjs): cache first. Full covers keep their
//   name when replaced: from the cache, refreshed in the background.
// - Videos, range requests, other sites and anything but GET go straight to
//   the network.
//
// On a "warm" message from a page, it fetches what is not cached yet: every
// page and its files (sw-precache.json, from scripts/site-cache.mjs), then
// every grid thumb (media/shelf/thumbs/list.json). That is background work:
// two at a time, low priority, paused while a page is loading.

const SITE = 'site-v1';
const COVERS = 'shelf-covers-v1';
const KEEP = [SITE, COVERS];
const scope = new URL(self.registration.scope);
const coversPath = `${scope.pathname}media/shelf/`;
const thumbsPath = `${coversPath}thumbs/`;
const buildPath = `${scope.pathname}_astro/`;
const precacheUrl = new URL('sw-precache.json', scope).href;
const thumbListUrl = new URL('media/shelf/thumbs/list.json', scope).href;
const versionKey = new URL('__precache-version', scope).href;
const ASSET = /\.(css|js|woff2|svg|webp|png|jpe?g|avif|ico)$/;
const FRESH_FOR = 10 * 60 * 1000;

// While a page or its files are loading, the warm-up waits.
let quietUntil = 0;
const hush = (ms) => { quietUntil = Math.max(quietUntil, Date.now() + ms); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (!KEEP.includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

/** Keep a copy, if it is a plain same-site answer worth keeping. */
const store = async (cache, key, response) => {
  if (!response.ok || response.type !== 'basic' || response.redirected) return;
  try {
    await cache.put(key, response);
  } catch {
    // Out of space: the page still works, it just is not kept.
  }
};

/** Fetch for a page, keeping a copy under `key`. */
const fetchAndStore = (cache, request, key = request) => {
  hush(3000);
  return fetch(request).then(async (response) => {
    await store(cache, key, response.clone());
    return response;
  });
};

const pageKey = (url) => `${url.origin}${url.pathname}`;

async function page(event) {
  const { request } = event;
  const cache = await caches.open(SITE);
  const key = pageKey(new URL(request.url));
  const hit = await cache.match(key);
  const fresh = fetchAndStore(cache, request, key);
  // The shelf embeds mutable data. Prefer a fresh document, retaining an offline fallback.
  if (new URL(request.url).pathname === scope.pathname + 'bookshelf/' && hit) {
    event.waitUntil(fresh.catch(() => {}));
    return Promise.race([fresh.then(res => res.ok ? res : hit).catch(() => hit),
      new Promise(resolve => setTimeout(() => resolve(hit), 2500))]);
  }
  if (!hit || ['no-cache', 'reload', 'no-store'].includes(request.cache)) {
    return fresh.catch((error) => hit ?? Promise.reject(error));
  }
  event.waitUntil(fresh.catch(() => {}));
  return hit;
}

async function cacheFirst(request, name) {
  const cache = await caches.open(name);
  return (await cache.match(request)) ?? fetchAndStore(cache, request);
}

async function staleWhileRevalidate(event, name, freshFor = 0) {
  const cache = await caches.open(name);
  const hit = await cache.match(event.request);
  if (!hit) return fetchAndStore(cache, event.request);
  const age = Date.now() - Date.parse(hit.headers.get('date') ?? '');
  if (!(age < freshFor)) event.waitUntil(fetchAndStore(cache, event.request).catch(() => {}));
  return hit;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate') hush(8000);
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(page(event));
  } else if (url.pathname.startsWith(coversPath)) {
    if (!url.pathname.endsWith('.webp')) return;
    const versioned = url.pathname.startsWith(thumbsPath) && url.searchParams.has('v');
    event.respondWith(versioned ? cacheFirst(request, COVERS) : staleWhileRevalidate(event, COVERS));
  } else if (url.pathname.startsWith(buildPath)) {
    event.respondWith(cacheFirst(request, SITE));
  } else if (ASSET.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, SITE, FRESH_FOR));
  }
});

/** Fetch each [url, key, init] in order, two at a time, yielding to pages. */
async function fill(cache, jobs) {
  let failed = false;
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      while (Date.now() < quietUntil) await sleep(500);
      const [url, key, init] = job;
      try {
        const response = await fetch(url, { priority: 'low', ...init });
        if (response.ok) await store(cache, key, response);
        else failed = true;
      } catch {
        failed = true;
      }
    }
  }));
  return !failed;
}

async function warmSite() {
  const response = await fetch(precacheUrl, { cache: 'no-cache' });
  if (!response.ok) return;
  const { version, files } = await response.json();
  const cache = await caches.open(SITE);
  const known = await (await cache.match(versionKey))?.text();
  const urls = files.map((file) => new URL(file, scope));

  // Build files from older deploys are never asked for again.
  const current = new Set(urls.map((url) => url.href));
  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.startsWith(buildPath) && !current.has(request.url)) await cache.delete(request);
  }

  const jobs = [];
  for (const url of urls) {
    const isPage = url.pathname.endsWith('/');
    const key = isPage ? pageKey(url) : url.href;
    // After a deploy, fetch every page again; other files only when missing.
    if ((isPage && known !== version) || !(await cache.match(key))) {
      jobs.push([url.href, key, isPage ? { cache: 'no-cache' } : {}]);
    }
  }
  if (await fill(cache, jobs)) await cache.put(versionKey, new Response(version));
}

async function warmCovers() {
  const response = await fetch(thumbListUrl, { cache: 'no-cache' });
  if (!response.ok) return;
  const wanted = (await response.json()).map((entry) => new URL(entry, thumbListUrl).href);
  const keep = new Set(wanted);
  const cache = await caches.open(COVERS);
  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.startsWith(thumbsPath) && !keep.has(request.url)) await cache.delete(request);
  }
  const jobs = [];
  for (const href of wanted) if (!(await cache.match(href))) jobs.push([href, href, {}]);
  await fill(cache, jobs);
}

let warming = null;

self.addEventListener('message', (event) => {
  // "warm-covers" is what pages from the previous version send.
  if (!['warm', 'warm-covers'].includes(event.data?.type)) return;
  warming ??= warmSite().catch(() => {})
    .then(() => warmCovers()).catch(() => {})
    .finally(() => { warming = null; });
  event.waitUntil(warming);
});

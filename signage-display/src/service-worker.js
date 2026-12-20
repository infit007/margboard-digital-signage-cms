/* eslint-disable no-restricted-globals */

// Reference required by Workbox InjectManifest during production build.
// eslint-disable-next-line no-undef
const __WB_MANIFEST_PLACEHOLDER = self.__WB_MANIFEST || [];

const CACHE_SHELL = 'html-shell-v2';
const CACHE_IMAGES = 'images-v2';
const CACHE_VIDEOS = 'videos-v2';
const CACHE_STATIC = 'static-v2';
const CACHE_API = 'api-v2';
const MAX_API_ENTRIES = 60;
const API_NETWORK_TIMEOUT_MS = 5000;

self.skipWaiting();

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_SHELL, CACHE_IMAGES, CACHE_VIDEOS, CACHE_STATIC, CACHE_API]);
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// Pre-cache shell for offline navigation
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_SHELL);
    try {
      await cache.add(new Request('/index.html', { cache: 'reload' }));
      await cache.add(new Request('/', { cache: 'reload' }));
    } catch {}
  })());
});

// Strip transient cache-buster params (e.g. _cb) so cache keys stay clean and matchable offline
function normalizeApiCacheKey(requestUrl) {
  try {
    const u = new URL(requestUrl);
    u.searchParams.delete('_cb');
    u.searchParams.delete('_ts');
    return u.toString();
  } catch {
    return requestUrl;
  }
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const toDelete = keys.slice(0, keys.length - maxEntries);
    await Promise.all(toDelete.map((req) => cache.delete(req)));
  } catch {}
}

// Message channel for cache warmup/purge
self.addEventListener('message', (event) => {
  const data = event?.data || {};
  if (data?.type === 'CACHE_URLS' && Array.isArray(data.urls)) {
    event.waitUntil((async () => {
      for (const url of data.urls) {
        try {
          const lower = String(url).toLowerCase();
          const isVideo = /\.(mp4|webm|ogg|avi|mov)(\?.*)?$/.test(lower);
          const isImage = /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/.test(lower);
          const bucket = isVideo ? CACHE_VIDEOS : (isImage ? CACHE_IMAGES : CACHE_STATIC);
          const cache = await caches.open(bucket);
          const req = new Request(url, { mode: 'no-cors' });
          const hit = await cache.match(req);
          if (!hit) {
            const res = await fetch(req).catch(() => null);
            if (res) {
              try { await cache.put(req, res.clone()); } catch {}
            }
          }
        } catch {}
      }
    })());
  }
  if (data?.type === 'PURGE_URLS' && Array.isArray(data.urls)) {
    event.waitUntil((async () => {
      const buckets = [CACHE_VIDEOS, CACHE_IMAGES, CACHE_STATIC];
      const targets = data.urls.map((u) => {
        try { const x = new URL(u); x.search = ''; return x.toString(); } catch { return u; }
      });
      for (const name of buckets) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          const normalized = req.url.split('?')[0];
          if (targets.includes(normalized) || targets.includes(req.url)) {
            try { await cache.delete(req); } catch {}
          }
        }
      }
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Only cache GET requests
  if (req.method !== 'GET') {
    event.respondWith(fetch(req));
    return;
  }

  // HTML navigations: NetworkFirst with shell fallback
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const net = await fetch(req);
        const cache = await caches.open(CACHE_SHELL);
        try { cache.put('/index.html', net.clone()); } catch {}
        return net;
      } catch {
        const cache = await caches.open(CACHE_SHELL);
        return (await cache.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  // Backend API: NetworkFirst with clean URL key and bounded cache size
  if (/\/api\//.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_API);
      const cacheKey = new Request(normalizeApiCacheKey(req.url), { method: 'GET' });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), API_NETWORK_TIMEOUT_MS);
      try {
        const net = await fetch(req, { signal: controller.signal });
        clearTimeout(timeout);
        if (net && net.ok) {
          try {
            await cache.put(cacheKey, net.clone());
            await trimCache(CACHE_API, MAX_API_ENTRIES);
          } catch {}
        }
        return net;
      } catch {
        clearTimeout(timeout);
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
        return new Response(JSON.stringify({ error: 'offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    })());
    return;
  }

  // Bypass SW for map tiles & routing services
  const isMapTile =
    /(^|\.)tile\.openstreetmap\.org$/i.test(url.hostname) ||
    /(^|\.)basemaps\.cartocdn\.com$/i.test(url.hostname) ||
    /(^|\.)stamen\.com$/i.test(url.hostname) ||
    /(^|\.)maptiler\.com$/i.test(url.hostname);
  const isRoutingService =
    /(^|\.)router\.project-osrm\.org$/i.test(url.hostname) ||
    /(^|\.)api\.mapbox\.com$/i.test(url.hostname);
  if (isMapTile || isRoutingService) {
    event.respondWith(fetch(new Request(req, { cache: 'no-store' })));
    return;
  }

  // Cross-origin videos bypass SW to avoid opaque range/stream issues
  const isVideoPath = req.destination === 'video' || /\.(mp4|webm|ogg|avi|mov)(\?.*)?$/.test(url.pathname);
  if (isVideoPath && url.origin !== self.location.origin) {
    event.respondWith(fetch(req));
    return;
  }

  // Same-origin videos: cache-first
  if (isVideoPath) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VIDEOS);
      const normalizedReq = new Request(req.url, { method: 'GET', mode: 'no-cors' });
      const hit = await cache.match(normalizedReq);
      if (hit) return hit;
      try {
        const net = await fetch(normalizedReq);
        if (net && net.type !== 'opaque') {
          try { await cache.put(normalizedReq, net.clone()); } catch {}
        }
        return net;
      } catch {
        return Response.error();
      }
    })());
    return;
  }

  // Images & static assets: StaleWhileRevalidate
  if (req.destination === 'image' || /\.(png|jpe?g|gif|webp|svg|css|js)(\?.*)?$/.test(url.pathname)) {
    event.respondWith((async () => {
      const isImage = req.destination === 'image' || /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/.test(url.pathname);
      const bucket = isImage ? CACHE_IMAGES : CACHE_STATIC;
      const cache = await caches.open(bucket);
      const hit = await cache.match(req);
      const fetchAndUpdate = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            try { cache.put(req, res.clone()); } catch {}
          }
          return res;
        })
        .catch(() => null);
      return hit || (await fetchAndUpdate) || Response.error();
    })());
  }
});

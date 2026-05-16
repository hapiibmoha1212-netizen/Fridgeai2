/* ─── FridgeAI Service Worker v2.0 ─────────────────────────────────────────── */
const CACHE_NAME = 'fridgeai-v2';
const STATIC_CACHE = 'fridgeai-static-v2';
const API_CACHE = 'fridgeai-api-v2';

// Assets to cache on install
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon.svg',
  // Fonts
  'https://fonts.googleapis.com/css2?family=Syne:wght@700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap',
];

// ── Install: pre-cache static assets ──────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      // Cache what we can, ignore failures (e.g. fonts offline)
      const results = await Promise.allSettled(
        STATIC_ASSETS.map(url => cache.add(url).catch(() => null))
      );
      console.log('[SW] Installed. Cached assets:', results.filter(r => r.status === 'fulfilled').length);
    }).then(() => self.skipWaiting())
  );
});

// ── Activate: clean old caches ─────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys
          .filter(k => k !== STATIC_CACHE && k !== API_CACHE)
          .map(k => {
            console.log('[SW] Deleting old cache:', k);
            return caches.delete(k);
          })
      );
    }).then(() => self.clients.claim())
  );
});

// ── Fetch: smart caching strategy ─────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and chrome-extension
  if (request.method !== 'GET') return;
  if (url.protocol === 'chrome-extension:') return;

  // Anthropic API — network only (never cache AI responses)
  if (url.hostname === 'api.anthropic.com') return;

  // Unsplash images — cache-first with fallback
  if (url.hostname === 'source.unsplash.com' || url.hostname === 'images.unsplash.com') {
    event.respondWith(imageStrategy(request));
    return;
  }

  // Google Fonts — stale-while-revalidate
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
    return;
  }

  // App shell — cache-first, fallback to network, fallback to offline page
  event.respondWith(cacheFirstWithOfflineFallback(request));
});

// ── Strategy: Cache-first with offline fallback ────────────────────────────────
async function cacheFirstWithOfflineFallback(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    // Return cached index.html for navigation requests (SPA)
    if (request.mode === 'navigate') {
      const fallback = await caches.match('/index.html');
      if (fallback) return fallback;
    }
    return new Response(offlineFallback(), {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }
}

// ── Strategy: Stale-while-revalidate ──────────────────────────────────────────
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const fetchPromise = fetch(request).then(response => {
    if (response.ok) cache.put(request, response.clone());
    return response;
  }).catch(() => null);

  return cached || fetchPromise;
}

// ── Strategy: Image cache with fallback ───────────────────────────────────────
async function imageStrategy(request) {
  const cache = await caches.open(API_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      // Only cache images < 2MB
      const clone = response.clone();
      const buffer = await clone.arrayBuffer();
      if (buffer.byteLength < 2 * 1024 * 1024) {
        cache.put(request, response.clone());
      }
    }
    return response;
  } catch {
    // Return a transparent 1px PNG as image fallback
    return new Response(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
      { headers: { 'Content-Type': 'image/png' } }
    );
  }
}

// ── Offline page HTML ─────────────────────────────────────────────────────────
function offlineFallback() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>FridgeAI — Offline</title>
<style>
  body { margin:0; background:#FFFCF7; font-family:'Plus Jakarta Sans',sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; flex-direction:column; gap:16px; padding:24px; text-align:center; }
  .icon { font-size:72px; animation:float 3s ease-in-out infinite; }
  @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-10px)} }
  h1 { font-size:24px; font-weight:800; color:#120D06; margin:0; }
  p { font-size:14px; color:#8A7860; max-width:280px; line-height:1.6; margin:0; }
  button { background:linear-gradient(135deg,#FF5C38,#FFAA00); color:#fff; border:none; border-radius:16px; padding:14px 28px; font-size:15px; font-weight:700; cursor:pointer; margin-top:8px; }
</style>
</head>
<body>
  <div class="icon">🧊</div>
  <h1>You're offline</h1>
  <p>FridgeAI needs internet to generate recipes. Connect and try again!</p>
  <button onclick="location.reload()">Try Again</button>
</body>
</html>`;
}

// ── Push notifications (future) ───────────────────────────────────────────────
self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'FridgeAI', {
      body: data.body || 'New recipe idea waiting for you!',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-96.png',
      vibrate: [100, 50, 100],
      data: { url: data.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data?.url || '/'));
});

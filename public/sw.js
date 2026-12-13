// Web Push Service Worker for Trend Ware Nepal
// Handles background push events, notification clicks, and safe bounded product photo caching.
// IMPORTANT: Never intercept HTML document navigations (req.mode === 'navigate') or /assets/* JS/CSS
// bundles here — doing so breaks iframe auth redirects (Chrome ERR_FAILED sad-face) and can serve
// stale HTML/chunk hashes across deployments.

const IMAGE_CACHE = 'np-images-v3';
const MAX_IMAGE_ENTRIES = 240;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== IMAGE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
    ])
  );
});

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
      await Promise.all(toDelete.map((req) => cache.delete(req)));
    }
  } catch {
    // ignore storage errors
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET' || req.mode === 'navigate') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  // Only cache immutable product photos (/api/img/*) with bounded LRU eviction.
  // All HTML navigations, API routes, SSE streams, and Vite hashed /assets/* pass through natively.
  if (!path.startsWith('/api/img/')) return;

  event.respondWith(
    caches.open(IMAGE_CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const netRes = await fetch(req);
      if (netRes && netRes.status === 200 && netRes.type === 'basic') {
        cache
          .put(req, netRes.clone())
          .then(() => trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES))
          .catch(() => undefined);
      }
      return netRes;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      try {
        data = { body: event.data.text() };
      } catch (err) {
        data = {};
      }
    }
  }

  const title = data.title || 'Store Notification';
  const options = {
    body: data.body || '',
    icon: data.icon || '/assets/logo-192.png',
    badge: data.badge || '/assets/notification-badge.png',
    tag: data.tag || undefined,
    renotify: false,
    data: {
      url: data.url || '/'
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // If a shop tab is already open, focus it
      for (const client of windowClients) {
        if ('focus' in client) {
          // a notification that points somewhere (e.g. "share your location") takes the open tab there too
          if (targetUrl !== '/' && 'navigate' in client) return client.focus().then(() => client.navigate(targetUrl)).catch(() => undefined);
          return client.focus();
        }
      }
      // Otherwise, open a new shop window
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

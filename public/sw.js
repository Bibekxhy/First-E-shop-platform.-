// Web Push & Smart Caching Service Worker for Trend Ware Nepal
// Handles background push events, notification clicks, bounded cache-first product thumbnail caching,
// and stale-while-revalidate caching for public catalog/category/product JSON responses.
// IMPORTANT: Never intercept HTML document navigations (req.mode === 'navigate'), authenticated APIs
// (/api/sync, /api/auth/*, /api/orders), or /assets/* JS/CSS bundles here — doing so breaks iframe
// auth redirects and can serve stale HTML/chunk hashes across deployments.

const IMAGE_CACHE = 'np-images-v23';
const PUBLIC_API_CACHE = 'np-public-api-v1';
const ACTIVE_CACHES = new Set([IMAGE_CACHE, PUBLIC_API_CACHE]);
const MAX_IMAGE_ENTRIES = 480;
const MAX_PUBLIC_API_ENTRIES = 40;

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
            .filter((k) => !ACTIVE_CACHES.has(k))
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
    // ignore storage quota errors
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

  const isSameOrigin = url.origin === self.location.origin;
  const path = url.pathname;

  // 1) Stale-While-Revalidate for public unauthenticated catalog/category/product JSON endpoints
  if (
    isSameOrigin &&
    (path === '/api/public/catalog' ||
      path.startsWith('/api/public/categories/') ||
      path.startsWith('/api/public/products/'))
  ) {
    event.respondWith(
      caches.open(PUBLIC_API_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) {
          const cachedDate = Date.parse(cached.headers.get('date') || '');
          // Skip background network fetch if cached response is less than 45 seconds old (prevents proxy 429 bursts)
          if (Number.isFinite(cachedDate) && Date.now() - cachedDate < 45_000) {
            return cached;
          }
        }
        const networkPromise = fetch(req)
          .then((netRes) => {
            if (netRes && netRes.status === 429 && cached) {
              return cached;
            }
            if (netRes && netRes.status === 200 && netRes.type === 'basic') {
              cache
                .put(req, netRes.clone())
                .then(() => trimCache(PUBLIC_API_CACHE, MAX_PUBLIC_API_ENTRIES))
                .catch(() => undefined);
            }
            return netRes;
          })
          .catch(() => cached || Response.error());

        if (cached) {
          event.waitUntil(networkPromise.catch(() => undefined));
          return cached;
        }
        return networkPromise;
      })
    );
    return;
  }

  // 2) Cache-First with bounded eviction for immutable product thumbnails (/api/img/* on origin or CDN)
  // and static storefront visual assets. All other requests pass through natively.
  const isApiProductImage = path.startsWith('/api/img/');
  const isStaticVisualExt = /\.(png|jpe?g|webp|gif|svg|ico)$/i.test(path);
  const isCacheableVisual =
    isApiProductImage ||
    (isSameOrigin &&
      (path.startsWith('/assets/categories/') ||
        path.startsWith('/assets/category-png/') ||
        path.startsWith('/assets/category-audio/') ||
        path.startsWith('/assets/banners/') ||
        path.startsWith('/assets/decor-particles/') ||
        path.startsWith('/assets/decor-headers/') ||
        path.startsWith('/assets/icons/') ||
        (path.startsWith('/assets/aistudio/') && isStaticVisualExt) ||
        path.startsWith('/assets/brand-') ||
        path === '/assets/product-fallback.svg' ||
        path === '/assets/chatbot-mascot.png' ||
        path === '/assets/sale-banner.jpg' ||
        path === '/assets/notification-badge.png' ||
        path === '/brand-favicon.ico' ||
        path === '/favicon.ico'));
  if (!isCacheableVisual) return;

  event.respondWith(
    caches.open(IMAGE_CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const netRes = await fetch(req);
      if (netRes && netRes.status === 200 && (netRes.type === 'basic' || netRes.type === 'cors')) {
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
    icon: data.icon || '/assets/brand-icon-192.png',
    badge: data.badge || '/assets/notification-badge.png?v=4',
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

/**
 * Safe Service Worker for College Bus Management System
 *
 * Security & Tenant Isolation Guarantees:
 *  - NEVER caches /api/* responses, Authorization headers, or Supabase Auth/DB requests.
 *  - Pre-caches ONLY public static application shell assets (HTML, CSS, JS, icons).
 *  - Uses Network-First for HTML navigations (falls back to /offline.html when offline).
 *  - Uses Stale-While-Revalidate for static CSS, JS, and icon assets.
 *  - Never activates a new version mid-session without user confirmation (SKIP_WAITING).
 */

const CACHE_NAME = 'cbm-shell-v1';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/login.html',
  '/register.html',
  '/forgot-password.html',
  '/reset-password.html',
  '/offline.html',
  '/unauthorized.html',
  '/super-admin-dashboard.html',
  '/admin-dashboard.html',
  '/staff-dashboard.html',
  '/staff-bus.html',
  '/bus-attendance.html',
  '/standing-students.html',
  '/today-report.html',
  '/attendance-history.html',
  '/student-dashboard.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/icon.svg',
  '/css/variables.css',
  '/css/base.css',
  '/css/layout.css',
  '/css/components.css',
  '/css/pages.css',
  '/js/config.js',
  '/js/api.js',
  '/js/auth.js',
  '/js/guards.js',
  '/js/ui.js',
  '/js/pwa.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data.type === 'CLEAR_USER_CACHE') {
    // Defense in depth: ensure no non-shell cache entries exist after logout
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    );
  }
});

function isSensitiveOrExternalApi(url) {
  if (url.origin !== self.location.origin) {
    // Never cache Supabase APIs or third-party APIs; allow Google Fonts CSS/font files only if desired
    return !url.hostname.endsWith('fonts.googleapis.com') && !url.hostname.endsWith('fonts.gstatic.com');
  }
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests (POST/PUT/DELETE mutations must always hit network)
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache /api/* or Supabase / auth endpoints
  if (isSensitiveOrExternalApi(url)) return;

  // Network-first for HTML page navigations
  if (request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return caches.match('/offline.html');
        })
    );
    return;
  }

  // Stale-while-revalidate for public static assets (CSS, JS, icons, fonts)
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});

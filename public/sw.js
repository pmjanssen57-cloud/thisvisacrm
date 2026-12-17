const CACHE_NAME = 'this-crm-shell-v0.18.31';
const OFFLINE_URL = '/offline.html';
const PRECACHE_URLS = [
  '/instructions-load-guard.js', '/instructions-load-guard.css',
  '/instructions-cover.js',
  '/agreement-cover.css',
  '/agreement-draft-state.js', '/agreement-library.js', '/studio-library.js', '/studio-library.css',
  '/instructions-case-plan.js', '/instructions-temporary-retirement.js',
  '/instructions-wording.js',
  '/agreement-services.js',
  '/fonts/website/montserrat-400.ttf',
  '/fonts/website/montserrat-500.ttf',
  '/fonts/website/montserrat-600.ttf',
  '/fonts/website/montserrat-700.ttf',
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/calm-theme.css',
  '/seasonal-pohutukawa.svg',
  '/ui-controls.css', '/crm-dialog.js', '/crm-dialog.css',
  '/calm-studio.css',
  '/precision-studio.css',
  '/calm-studio.js',
  '/instructions-studio.html',
  '/instructions-studio.js',
  '/instructions-people.js',
  '/instructions-people.css',
  '/instructions-builder.js',
  '/instructions-print-window.js',
  '/instructions-builder.css',
  '/instructions-print.css',
  '/agreement.html', '/agreement-review-shell.js', '/agreement-entry.js',
  '/agreement-studio.html',
  '/agreement-studio.js',
  '/agreement-cover-city.jpg',
  '/live-chat.html',
  '/live-chat.js',
  '/live-chat.css',
  '/live-chat-widget.js',
  '/turner-hopkins-logo.png',
  '/icon-desktop-64.png',
  '/icon-desktop-128.png',
  '/icon-desktop-192.png',
  '/icon-desktop-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.ico',
  '/favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('this-crm-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isPrivateRequest(url) {
  return url.pathname.startsWith('/api/')
    || url.pathname.startsWith('/.netlify/functions/')
    || url.pathname.startsWith('/.netlify/identity/');
}

function isStaticAsset(request, url) {
  if (url.origin !== self.location.origin || isPrivateRequest(url)) return false;
  return ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isPrivateRequest(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL))
    );
    return;
  }

  if (!isStaticAsset(request, url)) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

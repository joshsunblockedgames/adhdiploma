/* =====================================================================
   ADHDiploma: sw.js (a "service worker")
   ---------------------------------------------------------------------
   Only used by the online copy. It's what lets a phone install
   ADHDiploma as an app, and it keeps a copy of the page so the app still
   opens without internet.

   It always asks the internet first, so you see the newest data. The
   saved copy is only used when you're offline. The saved data is the
   encrypted file, so it still needs your password.
   ===================================================================== */
'use strict';

const CACHE_NAME = 'adhdiploma-v2';

// Start working straight away instead of waiting for every tab to close.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(
  // Delete copies saved by older versions of this file, then take over open pages.
  caches.keys()
    .then(names => Promise.all(names.filter(name => name !== CACHE_NAME).map(name => caches.delete(name))))
    .then(() => self.clients.claim())
));

self.addEventListener('fetch', event => {
  const request = event.request;
  // Only handle normal page loads from this site.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    // cache: 'no-cache' = always check with GitHub for a newer version (a tiny request
    // when nothing changed), so the home-screen app never shows an old copy.
    fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      })
      // No internet: use the last saved copy, if there is one.
      .catch(() => caches.match(request, { ignoreSearch: true }).then(saved => saved || Response.error()))
  );
});

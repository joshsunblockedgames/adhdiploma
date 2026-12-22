/* =====================================================================
   ADHDiploma: sw.js (a "service worker")
   ---------------------------------------------------------------------
   Only used by the online copy. It's what lets a phone install
   ADHDiploma as an app, and it keeps a copy of the page so the app still
   opens without internet.

   It always asks the internet first, so you see the newest data. The
   saved copy is only used when you're offline. The saved data is the
   encrypted file, so it still needs your password.

   It also shows your reminders. The phone starts this file by itself when one
   arrives, even if ADHDiploma is closed (see reminders.js).
   ===================================================================== */
'use strict';

const CACHE_NAME = 'adhdiploma-v4';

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
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  // The video player's address can have your TorBox key in it, so never save that one.
  if (pathname.endsWith('/watch.html')) return;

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

/* ---------- Reminders ---------- */

// Every message must show a notification, or iPhones take the permission away. So if the text
// can't be opened, it still says something.
self.addEventListener('push', event => event.waitUntil(
  openReminder(event.data ? event.data.text() : '')
    .catch(() => ({ title: 'Something is due soon', body: 'Open ADHDiploma to see what it is.', tag: 'unknown' }))
    .then(({ title, body, tag }) => self.registration.showNotification(title, { body, tag, icon: 'assets/icon-192.png' }))
));

// Tapping it opens ADHDiploma, or goes back to it if it's still open.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(pages =>
    pages.length ? pages[0].focus() : self.clients.openWindow(self.registration.scope)));
});

// The text is scrambled the same way as in sync.js. reminders.js left the key in IndexedDB.
async function openReminder(text) {
  const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const [iv, sealed] = text.split('.').map(bytes);
  const key = await crypto.subtle.importKey('raw', bytes(await savedKey()), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('reminder') }, key, sealed);
  return JSON.parse(new TextDecoder().decode(plain));
}

function savedKey() {
  return new Promise((done, failed) => {
    const open = indexedDB.open('adhdiploma', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = failed;
    open.onsuccess = () => {
      const read = open.result.transaction('keys').objectStore('keys').get('reminders');
      read.onsuccess = () => { open.result.close(); done(read.result); };
      read.onerror = failed;
    };
  });
}

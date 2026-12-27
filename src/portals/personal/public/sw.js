/* يخزن هيكل التطبيق فقط. لا يخزن أي رد من الواجهة البرمجية ولا أي بيانات مستخدم. */
/* global self, caches, fetch, URL */
try {
  self.importScripts('./precache.js')
} catch {
  /* بلا قائمة مسبقة: نخزن ما يُطلب. */
}
const CACHE = 'tw-personal-' + (self.__BUILD__ || 'dev')
const SHELL = [
  './',
  './manifest.webmanifest',
  './icons/mark.svg',
  './fonts/readex-ar.woff2',
  './brand/friend.webp',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([...SHELL, ...(self.__FILES__ || [])]))
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('tw-personal-') && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/'))
    return
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./', { ignoreSearch: true })))
    return
  }
  // ملفاتنا الثابتة لا يختلف محتواها برأس Origin، والتخزين المسبق يجلبها دونه.
  event.respondWith(
    caches.match(request, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone()
            void caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})

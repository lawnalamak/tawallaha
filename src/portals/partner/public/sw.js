/*
 * Keeps the app shell (the page and its files) so it opens with no signal. Answers of the service,
 * the session and customers' requests are never stored, and nothing outside this folder is touched.
 */
const CACHE = 'partner-shell-v1'
const SHELL = self.registration.scope
const ASSETS = new URL('assets/', SHELL).href

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(SHELL)))
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

async function keep(key, response) {
  const cache = await caches.open(CACHE)
  if (key === SHELL) {
    // A new page means a new version: the old version's files are dropped.
    const old = await cache.match(SHELL)
    if (old && (await old.text()) !== (await response.clone().text()))
      for (const stored of await cache.keys()) await cache.delete(stored)
  }
  await cache.put(key, response)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  url.hash = ''
  // The page is stored under its bare address: a query could carry something private.
  const page = request.mode === 'navigate' && url.origin + url.pathname === SHELL
  if (!page && !url.href.startsWith(ASSETS)) return
  const key = page ? SHELL : url.href
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) event.waitUntil(keep(key, response.clone()))
        return response
      })
      .catch(async () => (await caches.match(key)) ?? Response.error()),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window' })
      .then((windows) => {
        const open = windows.find((w) => w.url.startsWith(SHELL))
        return open ? open.focus() : self.clients.openWindow(SHELL + '#/notifications')
      }),
  )
})

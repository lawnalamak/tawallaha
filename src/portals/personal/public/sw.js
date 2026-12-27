/* يخزن ملفات البناء المعدودة وحدها. لا واجهة برمجية ولا جلسات ولا طلبات ولا مسارات خدمات أخرى. */
/* global self, caches, fetch, URL, Response */
try {
  self.importScripts('./precache.js')
} catch {
  /* بلا قائمة من البناء: لا نخزن شيئًا. */
}
const PREFIX = 'tw-personal-'
// البصمة من محتوى كل ملفات البناء وهذا الملف، فأي تغيير يفتح مخبأ جديدًا ويُمسح ما قبله.
const CACHE = PREFIX + (self.__BUILD__ || 'dev')
const inScope = (path) => new URL(path, self.registration.scope).href
const SHELL = inScope('./')
const PRECACHE = (self.__FILES__ || []).map(inScope)
// القائمة المغلقة: ما يُجلب عند التثبيت، وما يُحفظ عند أول استخدام (خطوط اللغات والأيقونات).
const STATIC = new Set([...PRECACHE, ...(self.__LAZY__ || []).map(inScope)])

const storable = (response) =>
  response.status === 200 &&
  response.type === 'basic' &&
  !response.redirected &&
  !/\bno-store\b/i.test(response.headers.get('cache-control') || '')

// مخبأ التطبيق وحده، لا caches.match الذي يبحث في مخابئ النطاق كله. ملفاتنا لا تختلف برأس Origin.
const fromCache = async (url) => (await caches.open(CACHE)).match(url, { ignoreVary: true })

async function precache() {
  const cache = await caches.open(CACHE)
  await Promise.all(
    PRECACHE.map(async (url) => {
      const response = await fetch(url, { cache: 'no-cache' })
      if (!response.ok) throw new Error('precache ' + response.status)
      if (storable(response)) await cache.put(url, response)
    }),
  )
  await self.skipWaiting()
}

async function clean() {
  const names = await caches.keys()
  await Promise.all(
    names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)),
  )
  await self.clients.claim()
}

async function serve(event) {
  const { request } = event
  const hit = await fromCache(request.url)
  if (hit) return hit
  const response = await fetch(request)
  if (storable(response)) {
    const copy = response.clone()
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request.url, copy)))
  }
  return response
}

self.addEventListener('install', (event) => event.waitUntil(precache()))
self.addEventListener('activate', (event) => event.waitUntil(clean()))
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.cache === 'no-store') return
  if (request.headers.has('range') || request.headers.has('authorization')) return
  if (request.mode === 'navigate') {
    // صفحة التطبيق وحدها لها بديل دون اتصال، ولا يُخزن ما يعود من التنقل.
    const url = new URL(request.url)
    const page = url.origin + url.pathname
    if (page === SHELL || page === SHELL + 'index.html')
      event.respondWith(fetch(request).catch(async () => (await fromCache(SHELL)) || Response.error()))
    return
  }
  if (STATIC.has(request.url)) event.respondWith(serve(event))
})

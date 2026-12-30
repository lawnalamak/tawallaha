import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { defaults, ORIGIN, server, type Server } from './api.harness'

describe('ملفات التطبيق وربط أندرويد', () => {
  let srv: Server
  before(async () => (srv = await server()))
  after(() => srv.stop())

  const get = (path: string) => srv.mf.dispatchFetch(ORIGIN + path, { redirect: 'manual' })

  test('يقدم ملفات /app/ بترويسات حماية، ولا يخزن الهيكل طويلًا', async () => {
    const page = await get('/app/')
    assert.equal(page.status, 200)
    assert.equal(await page.text(), 'asset:/app/')
    const csp = page.headers.get('content-security-policy')!
    assert.match(csp, /default-src 'self'/)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/)
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
    assert.equal(page.headers.get('cache-control'), 'no-cache')
    const asset = await get('/app/assets/index-abc123.js')
    assert.match(asset.headers.get('cache-control')!, /immutable/)
    assert.equal((await get('/app/sw.js')).headers.get('cache-control'), 'no-cache')
  })

  test('يحول /app إلى /app/ لأن روابط الملفات نسبية', async () => {
    const response = await get('/app?x=1')
    assert.equal(response.status, 308)
    assert.equal(response.headers.get('location'), ORIGIN + '/app/?x=1')
  })

  test('لا يقدم شيئًا خارج مساراته', async () => {
    for (const path of ['/', '/privacy', '/apple', '/api/other', '/app-old/x'])
      assert.equal((await get(path)).status, 404, path)
  })

  test('assetlinks غير موجود قبل ضبط بصمة التوقيع', async () => {
    assert.equal((await get('/.well-known/assetlinks.json')).status, 404)
  })

  test('assetlinks يحمل البصمات الصحيحة وحدها', async () => {
    const print = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(':')
    const other = await server({ ...defaults, PLAY_CERT_SHA256: `${print}, not-a-print` })
    try {
      const response = await other.mf.dispatchFetch(ORIGIN + '/.well-known/assetlinks.json')
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type')!, /application\/json/)
      assert.deepEqual(await response.json(), [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.tawallaha.personal',
            sha256_cert_fingerprints: [print.toUpperCase()],
          },
        },
      ])
    } finally {
      await other.stop()
    }
  })
})

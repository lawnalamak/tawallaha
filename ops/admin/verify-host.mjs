import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
const base = resolve(process.argv[2])
const origin = 'https://tawallaha.com'
const { outputFiles } = await build({
  entryPoints: [base + '/src/portals/admin/server/host.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  external: ['node:*'],
})
const token = randomBytes(32).toString('base64url')
const digest = createHash('sha256').update(token).digest('base64url')
const email = 'owner@example.invalid'
const password = randomBytes(20).toString('hex')
const config = {
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: '2025-12-01',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
  outboundService: () => {
    throw Error('External calls prohibited')
  },
  serviceBindings: {
    ASSETS: (req) => {
      const path = new URL(req.url).pathname
      if (req.headers.has('cookie')) throw Error('Cookies sent to assets')
      return new Response(
        readFileSync(base + '/dist/admin-site' + path + (path.endsWith('/') ? 'index.html' : '')),
      )
    },
  },
}
const gateway = await build({
  entryPoints: ['ops/admin/web-gateway.ts'],
  bundle: true,
  format: 'esm',
  write: false,
})
const web = {
  name: 'web',
  modules: true,
  script: gateway.outputFiles[0].text,
  compatibilityDate: '2025-12-01',
  serviceBindings: { ADMIN: 'admin', ASSETS: () => new Response('public site') },
  outboundService: () => {
    throw Error('no network')
  },
}
const mf = new Miniflare({
  workers: [
    web,
    {
      name: 'admin',
      ...config,
      bindings: {
        ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
        ADMIN_OWNER_SETUP: JSON.stringify({ email, digest, expiresAt: Date.now() + 3600000 }),
      },
    },
  ],
})
const api = (path, body, cookie = '', from = origin) =>
  mf.dispatchFetch(origin + '/api/admin/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin: from, 'x-admin-request': '1', 'content-type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  })
function otp(secret, delta = 0) {
  const bits = Array.from(secret, (x) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(x).toString(2).padStart(5, '0'),
  ).join('')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + delta))
  const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))))
    .update(counter)
    .digest()
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}
try {
  const page = await mf.dispatchFetch(origin + '/admin/', { headers: { cookie: 'unrelated=x' } })
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  const html = await page.text()
  assert.match(html, /لوحة الإدارة/)
  assert.doesNotMatch(html, /بيانات تجريبية/)
  const files = [...html.matchAll(/(?:src|href)="(\/admin\/assets\/[^"]+)"/g)]
  assert.ok(files.length >= 3)
  for (const [, url] of files) assert.equal((await mf.dispatchFetch(origin + url)).status, 200)
  assert.equal((await mf.dispatchFetch(origin + '/admin', { redirect: 'manual' })).status, 308)
  for (const path of ['/', '/partners', '/admin-other', '/app/', '/api/personal/session']) {
    assert.equal(await (await mf.dispatchFetch(origin + path)).text(), 'public site')
  }
  for (const path of ['/admin/debug', '/api/admin/session'])
    assert.ok([403, 404].includes((await mf.dispatchFetch(origin + path)).status))
  assert.equal((await api('session')).status, 401)
  assert.equal(
    (await api('auth/invite/accept', { token, password }, '', 'https://other.invalid')).status,
    403,
  )
  console.log('PASS assets, anonymous access, path and origin isolation')
  const accepted = await api('auth/invite/accept', { token, password })
  assert.equal(accepted.status, 200)
  const { enrollmentId, secret } = await accepted.json()
  assert.equal((await api('auth/invite/confirm', { enrollmentId, code: otp(secret) })).status, 204)
  assert.equal((await api('auth/invite/accept', { token, password })).status, 400)
  const auth = await api('auth/login', { email, password })
  assert.equal(auth.status, 200)
  const { challengeId } = await auth.json()
  assert.equal((await api('session')).status, 401)
  const verified = await api('auth/verify', { challengeId, code: otp(secret, 1) })
  assert.equal(verified.status, 200)
  const cookie = verified.headers.get('set-cookie')
  assert.ok(
    cookie.includes('HttpOnly') && cookie.includes('Secure') && cookie.includes('SameSite=Strict'),
  )
  const session = cookie.split(';')[0]
  const active = await (await api('session', null, session)).json()
  assert.equal(active.role, 'owner')
  assert.equal(active.basis, 'actual')
  assert.equal((await api('snapshot', null, session)).status, 200)
  assert.equal((await api('list/staff', {}, session)).status, 200)
  assert.equal((await api('list/requests', {}, session)).status, 503)
  console.log(
    'PASS owner activation, one-use invite, password + authenticator, owner session, no synthetic data',
  )
  assert.equal((await api('auth/logout', {}, session)).status, 204)
  assert.equal((await api('session', null, session)).status, 401)
  await mf.setOptions({ workers: [web, { name: 'admin', ...config }] })
  assert.equal((await api('session')).status, 503)
  console.log('PASS logout, revoked cookie, missing secrets fail closed')
} finally {
  await mf.dispose()
}

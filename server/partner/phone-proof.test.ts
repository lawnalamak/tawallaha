/**
 * TA-14: the host hands a proven number to the portal's internal door. A proof opens one session,
 * once, in the browser that started signing in. The real Durable Object runs on a local runtime;
 * the number and the proof are invented, and nothing reaches WhatsApp.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { identityKey, IDENTITY_HEADER, type Session } from '../../shared/contracts/partner'
import { keep, ORIGIN } from './testing'

const PHONE_A = '966500000001'
const PHONE_B = '966500000002'
const account = {
  name: 'ورشة التجربة',
  city: 'الرياض',
  service: 'تكييف',
  receiving: true,
  consentedAt: null,
}
const MINUTE = 60_000

let script = ''
let dir = ''
let runtime: Miniflare

const start = () =>
  new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2025-12-01',
    durableObjects: { PORTAL: { className: 'TestPortal', useSQLite: true } },
    durableObjectsPersist: dir,
  })

before(async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('./durable-worker.testing.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
  script = bundled.outputFiles[0].text
  dir = await mkdtemp(join(tmpdir(), 'partner-proof-'))
  runtime = start()
})
after(async () => {
  await runtime.dispose()
  await rm(dir, { recursive: true, force: true })
})

/** One browser. `startPhone` is what the portal does before sending a person to WhatsApp. */
function browser() {
  const self = {
    cookie: '',
    flow: '',
    identity: null as string | null,
    jar: () => [self.cookie, self.flow].filter(Boolean).join('; '),
    async call(path: string, post?: object | '', origin: string | null = ORIGIN) {
      const headers: Record<string, string> = {}
      if (self.jar()) headers.Cookie = self.jar()
      if (self.identity) headers[IDENTITY_HEADER] = self.identity
      if (post !== undefined && origin) headers.Origin = origin
      if (post) headers['Content-Type'] = 'application/json'
      const res = await runtime.dispatchFetch(`${ORIGIN}/partner/v1${path}`, {
        method: post === undefined ? 'GET' : 'POST',
        headers,
        body: post ? JSON.stringify(post) : undefined,
      })
      const set = res.headers.get('Set-Cookie')
      if (set) keep(self, set)
      const text = await res.text()
      return { status: res.status, body: (text ? JSON.parse(text) : undefined) as any }
    },
    async startPhone() {
      const res = await self.call('/phone/start', { phone: PHONE_A })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      // The stand-in behind this portal ends its link with the state it was given.
      return (res.body.link as string).slice(-64)
    },
    async session() {
      self.identity = null
      const found = (await self.call('/session')).body as Session | null
      self.identity = identityKey(found)
      return found
    },
  }
  return self
}
type Tab = ReturnType<typeof browser>

const proofFor = (state: string, ms = 5 * MINUTE) => ({
  id: crypto.randomUUID() + crypto.randomUUID(),
  state,
  expiresAt: Date.now() + ms,
})

/** What the host does when WhatsApp has proven `phone`, forwarding the browser's cookies. */
async function door(tab: Tab | null, body: object) {
  const res = await runtime.dispatchFetch('https://portal.internal/verified-phone', {
    method: 'POST',
    headers: tab?.jar() ? { Cookie: tab.jar() } : {},
    body: JSON.stringify(body),
  })
  const text = await res.text()
  const answer = (text ? JSON.parse(text) : {}) as { cookie?: string; error?: string }
  return { status: res.status, ...answer }
}
const open = (tab: Tab, answer: { cookie?: string }) => keep(tab, answer.cookie!)

test('a proof opens one session in the browser that started, and never again', async () => {
  const tab = browser()
  const proof = proofFor(await tab.startPhone())
  const first = await door(tab, { phone: PHONE_A, account, proof })
  assert.equal(first.status, 200, JSON.stringify(first))
  open(tab, first)
  assert.equal((await tab.session())!.role, 'owner')

  const again = await door(tab, { phone: PHONE_A, account, proof })
  assert.deepEqual([again.status, again.error, again.cookie], [409, 'proof_used', undefined])

  await runtime.dispose()
  runtime = start()
  assert.equal((await door(tab, { phone: PHONE_A, proof })).error, 'proof_used')
  assert.ok(await tab.session(), 'the session that was opened stays')
})

test('two calls at once with one proof open one session', async () => {
  const tab = browser()
  const proof = proofFor(await tab.startPhone())
  const both = await Promise.all([
    door(tab, { phone: PHONE_A, account, proof }),
    door(tab, { phone: PHONE_A, account, proof }),
  ])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
})

test('another browser cannot use the proof, and does not spend it', async () => {
  const mine = browser()
  const other = browser()
  const proof = proofFor(await mine.startPhone())
  await other.startPhone()
  for (const stranger of [other, browser(), null]) {
    const refused = await door(stranger, { phone: PHONE_A, account, proof })
    assert.deepEqual([refused.status, refused.error], [403, 'other_browser'])
  }
  assert.equal((await door(mine, { phone: PHONE_A, account, proof })).status, 200)
})

test('an expired, over-long or missing proof opens nothing', async () => {
  const tab = browser()
  const state = await tab.startPhone()
  for (const [ms, error] of [
    [-1000, 'proof_expired'],
    [60 * MINUTE, 'proof_expired'],
  ] as const) {
    const res = await door(tab, { phone: PHONE_A, account, proof: proofFor(state, ms) })
    assert.deepEqual([res.status, res.error], [410, error])
  }
  for (const body of [
    { phone: PHONE_A, account },
    { phone: PHONE_A, account, proof: { ...proofFor(state), id: 'short' } },
    { phone: PHONE_A, account, proof: { ...proofFor(state), state: 'x' } },
  ]) {
    const res = await door(tab, body)
    assert.deepEqual([res.status, res.error], [422, 'invalid'])
  }
})

test('a number with no partner record spends nothing', async () => {
  const tab = browser()
  const proof = proofFor(await tab.startPhone())
  const phone = '966500000009'
  const none = await door(tab, { phone, proof })
  assert.deepEqual([none.status, none.error], [404, 'no_partner'])
  assert.equal((await door(tab, { phone, account, proof })).status, 200)
})

test('signing in as another partner ends the earlier session in that browser', async () => {
  const tab = browser()
  open(tab, await door(tab, { phone: PHONE_A, account, proof: proofFor(await tab.startPhone()) }))
  const earlier = tab.cookie
  const first = (await tab.session())!.businessId
  open(tab, await door(tab, { phone: PHONE_B, account, proof: proofFor(await tab.startPhone()) }))
  assert.notEqual((await tab.session())!.businessId, first)

  const stale = browser()
  stale.cookie = earlier
  assert.equal(await stale.session(), null)
})

test('the public cannot reach the door, and another site cannot start a sign-in', async () => {
  const tab = browser()
  const proof = proofFor(await tab.startPhone())
  for (const path of ['/verified-phone', '/partner/v1/verified-phone']) {
    const res = await runtime.dispatchFetch(ORIGIN + path, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: tab.jar() },
      body: JSON.stringify({ phone: PHONE_A, account, proof }),
    })
    assert.equal(res.status, 404, path)
    assert.equal(res.headers.get('Set-Cookie'), null)
  }
  const elsewhere = await tab.call('/phone/start', { phone: PHONE_A }, 'https://elsewhere.test')
  assert.equal(elsewhere.status, 403)
})

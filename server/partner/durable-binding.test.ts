/**
 * The real object on a local runtime, reaching the WhatsApp record through a Service Binding. The
 * other end of the binding is the stand-in of wa-standin.testing.ts, not the WhatsApp worker.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare, Response as RuntimeResponse } from 'miniflare'
import { identityKey, IDENTITY_HEADER, type Session } from '../../shared/contracts/partner'
import { keep } from './testing'
import { waStandIn } from './wa-standin.testing'

const ORIGIN = 'https://portal.test'
const HOUR = 3_600_000
const PHONE_A = '966500000001'
const PHONE_B = '966500000002'
const account = {
  name: 'ورشة التجربة',
  city: 'الرياض',
  service: 'تكييف',
  receiving: true,
  consentedAt: null,
}
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'

const wa = waStandIn()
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
    serviceBindings: {
      async WHATSAPP(request: { url: string; text(): Promise<string> }) {
        const answer = await wa.handle(
          new Request(request.url, { method: 'POST', body: await request.text() }),
        )
        return new RuntimeResponse(await answer.text(), { status: answer.status })
      },
    },
  })

before(async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('./durable-worker.testing.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
  script = bundled.outputFiles[0].text
  dir = await mkdtemp(join(tmpdir(), 'partner-binding-'))
  runtime = start()
})
after(async () => {
  await runtime.dispose()
  await rm(dir, { recursive: true, force: true })
})

function browser() {
  const self = {
    cookie: '',
    flow: '',
    identity: null as string | null,
    async call(path: string, body?: unknown, key?: string) {
      const headers: Record<string, string> = {}
      const jar = [self.cookie, self.flow].filter(Boolean).join('; ')
      if (jar) headers.Cookie = jar
      if (self.identity) headers[IDENTITY_HEADER] = self.identity
      if (key) headers['Idempotency-Key'] = key
      if (body !== undefined)
        Object.assign(headers, { Origin: ORIGIN, 'Content-Type': 'application/json' })
      const res = await runtime.dispatchFetch(`${ORIGIN}/partner/v1${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const set = res.headers.get('Set-Cookie')
      if (set) keep(self, set)
      const text = await res.text()
      return { status: res.status, body: text ? JSON.parse(text) : undefined }
    },
    async whoAmI() {
      self.identity = null
      const session = (await self.call('/session')).body as Session | null
      self.identity = identityKey(session)
      return session
    },
  }
  return self
}
const mailedCode = async () =>
  (await (
    await runtime.dispatchFetch('https://portal.test/test/code', { method: 'POST', body: '{}' })
  ).json()) as string

async function byPhone(phone: string) {
  const res = await runtime.dispatchFetch('https://portal.internal/verified-phone', {
    method: 'POST',
    body: JSON.stringify({ phone, account }),
  })
  const tab = browser()
  tab.cookie = ((await res.json()) as { cookie: string }).cookie.split(';')[0]
  await tab.whoAmI()
  return tab
}

const offer = () => ({
  type: 'send_offer',
  offer: {
    form: 'quick',
    kind: 'total',
    price: 200,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
    durationMinutes: 120,
    terms: '',
    warranty: '',
    validUntil: new Date(Date.now() + 24 * HOUR).toISOString(),
    note: '',
    attachments: [],
  },
})
const ids = (list: { body: { items: { id: string }[] } }) => list.body.items.map((r) => r.id)

test('phone and email sign-in reach only their own requests through the binding', async () => {
  const mineA = wa.invite(PHONE_A)
  const mineB = wa.invite(PHONE_B)
  const a = await byPhone(PHONE_A)
  const first = await byPhone(PHONE_B)
  const linked = await first.call('/auth/email/link', { email: 'b@demo.example' })
  await first.call('/auth/email/link/verify', {
    challengeId: linked.body.challengeId,
    code: await mailedCode(),
  })
  const b = browser()
  const started = await b.call('/auth/email/start', { email: 'b@demo.example' })
  const signed = await b.call('/auth/email/verify', {
    challengeId: started.body.challengeId,
    code: await mailedCode(),
  })
  assert.equal(signed.body.outcome, 'signed_in')
  await b.whoAmI()

  assert.deepEqual(ids(await a.call(LIST)), [mineA])
  assert.deepEqual(ids(await b.call(LIST)), [mineB])
  assert.equal((await a.call(`/requests/${mineB}`)).status, 404)
  assert.equal((await b.call(`/requests/${mineA}/commands`, offer(), 'k-cross')).status, 404)
  assert.equal(wa.writes, 0)
})

test('a lost answer, a portal restart and the same key still write one offer', async () => {
  const id = wa.invite(PHONE_A)
  const tab = await byPhone(PHONE_A)
  const command = offer()
  const written = wa.writes
  wa.loseReply = true
  assert.equal((await tab.call(`/requests/${id}/commands`, command, 'k-lost')).status, 503)
  wa.loseReply = false

  await runtime.dispose()
  runtime = start()
  const again = await tab.call(`/requests/${id}/commands`, command, 'k-lost')
  assert.equal(again.status, 200)
  assert.equal(again.body.state, 'offered')
  assert.equal(wa.writes - written, 1)
  assert.equal(wa.offersOf(id).length, 1)
})

test('an offer that arrived first is not reported as this one', async () => {
  const id = wa.invite(PHONE_A)
  const tab = await byPhone(PHONE_A)
  const written = wa.writes
  wa.naive = true
  wa.beforeApply = (target) => void wa.whatsappOffer(target, 200)
  const res = await tab.call(`/requests/${id}/commands`, offer(), 'k-race')
  wa.naive = false
  wa.beforeApply = null
  assert.deepEqual([res.status, res.body], [409, { error: 'existing_offer' }])
  assert.equal(wa.writes, written)
})

test('a failing binding shows an error, not an empty list', async () => {
  const tab = await byPhone(PHONE_A)
  wa.down = true
  const res = await tab.call(LIST)
  wa.down = false
  assert.deepEqual([res.status, res.body], [503, { error: 'unavailable' }])
})

test('an email registration through the binding survives restarts, before and after it lands', async () => {
  const email = 'new@demo.example'
  const tab = browser()
  const started = await tab.call('/auth/email/start', { email })
  const { challengeId } = started.body
  const proven = await tab.call('/auth/email/verify', { challengeId, code: await mailedCode() })
  assert.equal(proven.body.outcome, 'no_partner')
  const details = {
    type: 'company',
    name: 'ورشة البريد',
    city: 'الرياض',
    service: 'نجارة',
    consent: true,
    challengeId,
  }

  wa.loseReply = true
  assert.equal((await tab.call('/auth/email/register', details, 'k-new')).status, 503)
  wa.loseReply = false
  await runtime.dispose()
  runtime = start()
  const made = await tab.call('/auth/email/register', details, 'k-new')
  assert.equal(made.status, 200)
  assert.equal(wa.registered.size, 1)

  await runtime.dispose()
  runtime = start()
  await tab.whoAmI()
  const shown = (await tab.call('/workspace')).body
  assert.deepEqual([shown.loginEmail, shown.business.contacts.whatsapp], [email, ''])
  const asked = wa.partners.length
  assert.deepEqual((await tab.call(LIST)).body.items, [])
  assert.equal(wa.partners.length, asked)
})

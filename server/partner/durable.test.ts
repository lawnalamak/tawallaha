/** The Durable Object on a real local runtime, with its storage written to disk. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { identityKey, IDENTITY_HEADER, type Session } from '../../shared/contracts/partner'
import { keep, phoneHandoff } from './testing'

const ORIGIN = 'https://portal.test'
const HOUR = 3_600_000
const PHONE_A = '966500000001'
const PHONE_B = '966500000002'
const REQUEST = 'req_biz_a_0'
const account = {
  name: 'ورشة التجربة',
  city: 'الرياض',
  service: 'تكييف',
  receiving: true,
  consentedAt: null,
}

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
async function restart() {
  await runtime.dispose()
  runtime = start()
}

before(async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('./durable-worker.testing.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
  script = bundled.outputFiles[0].text
  dir = await mkdtemp(join(tmpdir(), 'partner-do-'))
  runtime = start()
})
after(async () => {
  await runtime.dispose()
  await rm(dir, { recursive: true, force: true })
})

/** A test-only door into the object: fake mail, fake record, clock and stored keys. */
async function control<T>(action: string, body: object = {}): Promise<T> {
  const res = await runtime.dispatchFetch(`https://portal.test/test/${action}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return (await res.json()) as T
}

/** `address` stands for what the platform puts in CF-Connecting-IP. */
function browser(address?: string) {
  const self = {
    cookie: '',
    flow: '',
    identity: null as string | null,
    async call(path: string, body?: unknown, key?: string) {
      const headers: Record<string, string> = {}
      if (address) headers['CF-Connecting-IP'] = address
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

/** What the host does after WhatsApp verification. */
async function verified(phone: string, withAccount = true) {
  const res = await phoneHandoff((url, init) => runtime.dispatchFetch(url, init), {
    phone,
    account: withAccount ? account : undefined,
  })
  if (res.status !== 200) return { status: res.status, tab: null }
  const tab = browser()
  tab.cookie = ((await res.json()) as { cookie: string }).cookie.split(';')[0]
  await tab.whoAmI()
  return { status: res.status, tab }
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
    validUntil: new Date(Date.now() + 12 * HOUR).toISOString(),
    note: '',
    attachments: [],
  },
})
const keys = () => control<string[]>('keys')
const kinds = async () => [...new Set((await keys()).map((k) => k.split(':')[0]))].sort()

test('a new object holds nothing and knows no partner', async () => {
  assert.equal((await verified(PHONE_A, false)).status, 404)
  assert.deepEqual(await keys(), [])
})

test('accounts, sessions, mail links and sent offers survive a restart', async () => {
  const { tab } = await verified(PHONE_A)
  const linked = await tab!.call('/auth/email/link', { email: 'new@demo.example' })
  const code = await control<string>('code')
  const done = await tab!.call('/auth/email/link/verify', { challengeId: linked.body.challengeId, code })
  assert.equal(done.status, 204)
  const command = offer()
  assert.equal((await tab!.call(`/requests/${REQUEST}/commands`, command, 'k1')).status, 200)

  await restart()
  const workspace = await tab!.call('/workspace')
  assert.equal(workspace.status, 200)
  assert.equal(workspace.body.loginEmail, 'new@demo.example')
  assert.equal(workspace.body.business.name, account.name)
  // The resend is recognised from the stored receipt; the restarted record is not written again.
  const before = await control<number>('applied')
  const again = await tab!.call(`/requests/${REQUEST}/commands`, command, 'k1')
  assert.equal(again.status, 200)
  assert.equal(await control<number>('applied'), before)

  const other = browser()
  const started = await other.call('/auth/email/start', { email: 'new@demo.example' })
  const next = await control<string>('code')
  const signed = await other.call('/auth/email/verify', {
    challengeId: started.body.challengeId,
    code: next,
  })
  assert.equal(signed.body.outcome, 'signed_in')
  assert.equal((await other.whoAmI())!.businessId, (await tab!.whoAmI())!.businessId)
})

test('two accounts stay apart in one object', async () => {
  const a = (await verified(PHONE_A)).tab!
  const b = (await verified(PHONE_B)).tab!
  assert.notEqual((await a.whoAmI())!.businessId, (await b.whoAmI())!.businessId)
  assert.equal((await b.call(`/requests/${REQUEST}`)).status, 404)
  assert.equal((await a.call(`/requests/${REQUEST}`)).status, 200)
  b.identity = a.identity
  assert.equal((await b.call('/workspace')).status, 409)
})

test('a record that fails gives an error, not zeros', async () => {
  const a = (await verified(PHONE_A)).tab!
  await control('down', { down: true })
  const dashboard = await a.call('/dashboard')
  assert.deepEqual([dashboard.status, dashboard.body], [503, { error: 'unavailable' }])
  await control('down', { down: false })
  assert.equal((await a.call('/dashboard')).status, 200)
})

test('a transaction that throws leaves nothing, and transactions run one at a time', async () => {
  assert.deepEqual(await control('atomic'), { kept: false, sends: 20, left: [0, 1] })
})

test('the alarm removes what has expired and keeps accounts and mail links', async () => {
  await browser().call('/auth/email/start', { email: 'left@demo.example' })
  const proven = browser()
  const started = await proven.call('/auth/email/start', { email: 'proven@demo.example' })
  await proven.call('/auth/email/verify', {
    challengeId: started.body.challengeId,
    code: await control<string>('code'),
  })
  assert.ok((await kinds()).includes('challenges'))
  assert.ok((await kinds()).includes('identities'), 'a proven address is kept for a while')
  assert.ok(await control<number | null>('alarm-at'), 'cleaning is scheduled')
  await control('alarm', { ahead: 8 * 24 * HOUR })
  assert.deepEqual(await kinds(), ['business', 'email', 'emailof', 'whatsapp'])
  assert.equal(await control<number | null>('alarm-at'), null)
})

test('a new short-lived record is not left waiting for a much later cleaning', async () => {
  await verified(PHONE_A)
  // Past the life of the phone proof that sign-in spent, so only the session is left.
  await control('alarm', { ahead: HOUR })
  const later = (await control<number>('alarm-at'))!
  assert.ok(later > Date.now() + 2 * HOUR, 'only a long session is left to expire')
  await browser().call('/auth/email/start', { email: 'short@demo.example' })
  assert.ok((await control<number>('alarm-at'))! <= Date.now() + HOUR)
})

test('without a secret or an origin nothing is served', async () => {
  await control('unconfigured', { on: true })
  const res = await browser().call('/session')
  assert.deepEqual([res.status, res.body], [503, { error: 'unavailable' }])
  await control('unconfigured', { on: false })
})

test('two starts at once share one message, and one failure, inside the object', async () => {
  const tab = browser()
  const email = 'slow@demo.example'
  // The first answer gives this browser its cookie, which the two starts below then share.
  await tab.call('/auth/email/start', { email: 'first@demo.example' })
  const before = await control<number>('mail', { slow: 300, failing: true })
  const tried = await control<number>('attempts')

  const failed = await Promise.all([
    tab.call('/auth/email/start', { email }),
    tab.call('/auth/email/start', { email }),
  ])
  assert.deepEqual(
    failed.map((r) => r.status),
    [503, 503],
  )
  assert.equal((await control<number>('attempts')) - tried, 1)

  await control('mail', { slow: 300 })
  const sent = await Promise.all([
    tab.call('/auth/email/start', { email }),
    tab.call('/auth/email/start', { email }),
  ])
  assert.deepEqual(
    sent.map((r) => r.status),
    [200, 200],
  )
  assert.equal(sent[0].body.challengeId, sent[1].body.challengeId)
  assert.equal((await control<number>('mail')) - before, 1)
})

test('limits per source hold under parallel requests and a restart, and keep no address', async () => {
  const HERE = '203.0.113.50'
  const start = (address: string, email: string) => browser(address).call('/auth/email/start', { email })
  const guess = () =>
    browser(HERE).call('/auth/email/verify', { challengeId: 'ch_none', code: '000000' })
  const count = (answers: { status: number }[], status: number) =>
    answers.filter((a) => a.status === status).length

  const starts = await Promise.all(
    Array.from({ length: 40 }, (_, i) => start(HERE, `burst-${i}@demo.example`)),
  )
  assert.deepEqual([count(starts, 200), count(starts, 429)], [20, 20])
  const tries = await Promise.all(Array.from({ length: 90 }, guess))
  assert.deepEqual([count(tries, 410), count(tries, 429)], [60, 30])

  await restart()
  assert.deepEqual((await start(HERE, 'after@demo.example')).body, { error: 'rate_limited' })
  assert.equal((await guess()).status, 429)
  assert.equal((await start('198.51.100.60', 'after@demo.example')).status, 200)

  const stored = await control<[string, unknown][]>('dump')
  assert.equal(JSON.stringify(stored).includes(HERE), false)
  const keys = stored.map(([key]) => key)
  assert.ok(keys.some((k) => /^sources:sends:[0-9a-f]{64}$/.test(k)))
  assert.ok(keys.some((k) => /^sources:tries:[0-9a-f]{64}$/.test(k)))
  assert.ok(keys.some((k) => k.startsWith('asked:')))

  await control('alarm', { ahead: 2 * HOUR })
  const left = await control<string[]>('keys')
  assert.deepEqual(
    left.filter((k) => /^(sources|asked|challenges):/.test(k)),
    [],
  )
})

test('a staff invitation, its browser grant and a joined seat survive separate restarts', async () => {
  const enableTeam = () => control('team', { on: true })
  await enableTeam()
  try {
    const owner = (await verified(PHONE_A)).tab!
    const employee = {
      id: 'client-only',
      phone: '966500000098',
      name: 'فني اختبار',
      role: 'technician',
      branchIds: [],
      state: 'invited',
    }
    const sent = await owner.call('/workspace/actions', { type: 'save_employee', employee }, 'seat')
    assert.equal(sent.status, 200, JSON.stringify(sent.body.error))
    await restart()
    await enableTeam()
    const staff = browser('198.51.100.151')
    const login = async () => {
      const challenge = await staff.call('/phone/code', { phone: employee.phone, consent: true })
      return staff.call('/phone/code/verify', {
        challengeId: challenge.body.challengeId,
        code: await control<string>('team-code'),
      })
    }
    assert.equal((await login()).body.error, 'no_partner')
    await restart()
    await enableTeam()
    const offers = await staff.call('/team/join')
    assert.equal(offers.status, 200)
    const { inviteId } = offers.body[0]
    const joined = await staff.call('/team/join', { inviteId, accept: true }, 'accept')
    assert.equal(joined.status, 204)
    const me = await staff.whoAmI()
    assert.equal(me?.role, 'technician')
    assert.equal(me?.businessId, (await owner.whoAmI())?.businessId)
    await restart()
    await enableTeam()
    assert.equal((await staff.whoAmI())?.employeeId, me?.employeeId)
    await staff.call('/session/end', {})
    assert.equal((await login()).status, 200)
    assert.equal((await staff.whoAmI())?.employeeId, me?.employeeId)
    const revoke = await owner.call(
      '/workspace/actions',
      { type: 'remove_employee', id: me!.employeeId },
      'revoke',
    )
    assert.equal(revoke.status, 200)
    assert.equal(await staff.whoAmI(), null)
    const keys = await control<string[]>('keys')
    assert.ok(!keys.some((key) => /^(staff|staffInvites|joinProofs):/.test(key)))
  } finally {
    await control('team', { on: false })
  }
})

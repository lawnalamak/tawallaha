/** Codes per source: how many messages and how many tries one address gets, and what is kept. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { durableStore, type ObjectStorage, type StorageOps } from './durable-store'
import { sourceNetwork } from './limits'
import { sha256 } from './secrets'
import { browser, EMAIL_A, fakeServer, PHONE_A, type FakeServer } from './testing'

const HOUR = 3_600_000
const HERE = '203.0.113.7'
const ELSEWHERE = '198.51.100.20'

const start = (server: FakeServer, address: string | undefined, email: string) =>
  browser(server, address).post('/auth/email/start', { email })

/** Uses up `count` code messages from one address, each for another mailbox and browser. */
async function spend(server: FakeServer, address: string | undefined, count: number, tag = 'spent') {
  for (let i = 0; i < count; i++) {
    const answer = await start(server, address, `${tag}-${i}@demo.example`)
    assert.equal(answer.status, 200, `message ${i + 1}`)
  }
}

const refused = (answer: { status: number; body?: unknown }) =>
  assert.deepEqual([answer.status, answer.body], [429, { error: 'rate_limited' }])

test('one source gets 20 code messages an hour, whatever mailboxes and browsers it uses', async () => {
  const server = fakeServer()
  await spend(server, HERE, 20)
  refused(await start(server, HERE, EMAIL_A))
  assert.equal(server.mailer.sent.length, 20)
  // Someone else is not slowed by it, for the same mailbox either.
  assert.equal((await start(server, ELSEWHERE, EMAIL_A)).status, 200)
  server.clock.ahead = HOUR + 1000
  assert.equal((await start(server, HERE, 'later@demo.example')).status, 200)
})

test('resending and linking count against the same source', async () => {
  const server = fakeServer()
  const tab = browser(server, HERE)
  const first = await tab.post('/auth/email/start', { email: EMAIL_A })
  const owner = browser(server, ELSEWHERE)
  await owner.signIn(EMAIL_A)
  const linking = browser(server, HERE)
  Object.assign(linking, { cookie: owner.cookie, identity: owner.identity })
  await spend(server, HERE, 18)
  server.clock.ahead = 61_000
  const again = await tab.post('/auth/email/resend', { challengeId: first.body.challengeId })
  assert.equal(again.status, 200)
  const sent = server.mailer.sent.length
  refused(await linking.post('/auth/email/link', { email: 'second@demo.example' }))
  server.clock.ahead += 61_000
  refused(await tab.post('/auth/email/resend', { challengeId: first.body.challengeId }))
  assert.equal(server.mailer.sent.length, sent)
  // A refused resend leaves the code that was sent usable.
  const code = server.mailer.sent.filter((m) => m.to === EMAIL_A).at(-1)!.code
  const done = await tab.post('/auth/email/verify', { challengeId: first.body.challengeId, code })
  assert.equal(done.status, 200)
})

test('asking again for a code already on its way costs the source nothing', async () => {
  const server = fakeServer()
  const tab = browser(server, HERE)
  for (let i = 0; i < 30; i++)
    assert.equal((await tab.post('/auth/email/start', { email: EMAIL_A })).status, 200)
  assert.equal(server.mailer.sent.length, 1)
  await spend(server, HERE, 19)
})

test('one source gets 60 code tries an hour, and past that no code is looked at', async () => {
  const server = fakeServer()
  const tab = browser(server, ELSEWHERE)
  const started = await tab.post('/auth/email/start', { email: EMAIL_A })
  const { challengeId } = started.body
  const code = server.mailer.sent.at(-1)!.code
  const guesser = browser(server, HERE)
  for (let i = 0; i < 60; i++) {
    const answer = await guesser.post('/auth/email/verify', { challengeId: 'ch_none', code: '000000' })
    assert.equal(answer.status, 410, `try ${i + 1}`)
  }
  // The right code, from the same browser but the exhausted source: not checked, not used up.
  const sameBrowser = browser(server, HERE)
  sameBrowser.flow = tab.flow
  refused(await sameBrowser.post('/auth/email/verify', { challengeId, code }))
  assert.equal(sameBrowser.cookie, '')
  assert.equal(server.store.data().challenges[challengeId].attempts, 0)
  const done = await tab.post('/auth/email/verify', { challengeId, code })
  assert.deepEqual([done.status, done.body], [200, { outcome: 'signed_in' }])
})

test('tries at a code being linked count too', async () => {
  const server = fakeServer()
  const owner = browser(server, HERE)
  await owner.signIn(EMAIL_A) // one of the 60 tries
  const started = await owner.post('/auth/email/link', { email: 'second@demo.example' })
  const { challengeId } = started.body
  for (let i = 0; i < 59; i++)
    await owner.post('/auth/email/link/verify', { challengeId: 'ch_none', code: '000000' })
  const code = server.mailer.sent.at(-1)!.code
  refused(await owner.post('/auth/email/link/verify', { challengeId, code }))
  assert.equal(server.store.data().emails['second@demo.example'], undefined)
})

test('parallel requests cannot overshoot either limit', async () => {
  const server = fakeServer()
  // Every request pauses after each of its transactions, so the others run in between: a count
  // read in one transaction and written in another would let them all through.
  const { transaction } = server.store
  server.store.transaction = async (work) => {
    const result = await transaction(work)
    await new Promise((done) => setImmediate(done))
    return result
  }
  const starts = await Promise.all(
    Array.from({ length: 50 }, (_, i) => start(server, HERE, `burst-${i}@demo.example`)),
  )
  assert.equal(starts.filter((a) => a.status === 200).length, 20)
  assert.equal(starts.filter((a) => a.status === 429).length, 30)
  assert.equal(server.mailer.sent.length, 20)
  const tries = await Promise.all(
    Array.from({ length: 100 }, () =>
      browser(server, HERE).post('/auth/email/verify', { challengeId: 'ch_none', code: '000000' }),
    ),
  )
  assert.equal(tries.filter((a) => a.status === 410).length, 60)
  assert.equal(tries.filter((a) => a.status === 429).length, 40)
})

test('the address is kept nowhere, neither as it is nor as a plain hash', async () => {
  const server = fakeServer()
  await browser(server, HERE).signIn(EMAIL_A)
  await start(server, HERE, 'other@demo.example')
  const kept = JSON.stringify(server.store.data())
  for (const text of [HERE, await sha256(HERE), await sha256('source:' + HERE)])
    assert.equal(kept.includes(text), false)
  assert.equal(Object.keys(server.store.data().sources).length, 2)
})

test('one IPv6 /64 is one source, and an IPv4 address written as IPv6 is that address', async () => {
  assert.equal(sourceNetwork('2001:db8:1:2:aaaa::1'), sourceNetwork('2001:0DB8:0001:0002::9'))
  assert.notEqual(sourceNetwork('2001:db8:1:2::1'), sourceNetwork('2001:db8:1:3::1'))
  assert.equal(sourceNetwork('2001:db8::1'), sourceNetwork('2001:db8:0:0:ffff::2'))
  assert.equal(sourceNetwork('::ffff:203.0.113.7'), HERE)
  assert.equal(sourceNetwork(HERE), HERE)
  const server = fakeServer()
  await spend(server, '2001:db8:1:2::10', 20)
  refused(await start(server, '2001:db8:1:2:ffff:ffff:ffff:ffff', EMAIL_A))
  assert.equal((await start(server, '2001:db8:1:3::10', EMAIL_A)).status, 200)
})

test('requests with no source the platform names share one limit', async () => {
  const server = fakeServer()
  await spend(server, undefined, 20)
  refused(await start(server, undefined, EMAIL_A))
})

test('the host says what the trusted source is; a header the caller writes is not one', async () => {
  const server = fakeServer(undefined, { source: (request) => request.headers.get('X-Host-Source') })
  // The API is told to read another header, so changing CF-Connecting-IP changes nothing.
  for (let i = 0; i < 20; i++)
    assert.equal((await start(server, `203.0.113.${i}`, `h-${i}@demo.example`)).status, 200)
  refused(await start(server, '203.0.113.99', EMAIL_A))

  const usual = fakeServer()
  await spend(usual, HERE, 20)
  const spoofed = await usual.api.handle(
    new Request('https://portal.test/partner/v1/auth/email/start', {
      method: 'POST',
      headers: {
        Origin: 'https://portal.test',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': HERE,
        'X-Forwarded-For': ELSEWHERE,
        'X-Real-IP': ELSEWHERE,
      },
      body: JSON.stringify({ email: EMAIL_A }),
    }),
  )
  assert.equal(spoofed.status, 429)
})

test('a message that fails to send signs nobody in, and still counts for its source', async () => {
  const server = fakeServer()
  server.mailer.failing = true
  for (let i = 0; i < 20; i++) {
    const tab = browser(server, HERE)
    const answer = await tab.post('/auth/email/start', { email: `down-${i}@demo.example` })
    assert.deepEqual([answer.status, answer.body], [503, { error: 'unavailable' }])
    assert.equal(tab.cookie, '')
  }
  server.mailer.failing = false
  refused(await start(server, HERE, EMAIL_A))
  const data = server.store.data()
  assert.deepEqual([data.challenges, data.asked, data.sessions], [{}, {}, {}])
  assert.equal((await start(server, ELSEWHERE, EMAIL_A)).status, 200)
})

test('signing in by phone is untouched by the limits and by a mail outage', async () => {
  const server = fakeServer()
  await spend(server, HERE, 20)
  for (let i = 0; i < 60; i++)
    await browser(server, HERE).post('/auth/email/verify', { challengeId: 'ch_none', code: '1' })
  server.mailer.failing = true
  const cookie = await server.api.sessionForVerifiedPhone(PHONE_A)
  assert.ok(cookie)
  const tab = browser(server, HERE)
  tab.cookie = cookie.split(';')[0]
  assert.equal((await tab.whoAmI())?.businessId, 'biz_a')
})

test('one browser or mailbox is never handed the code of another', async () => {
  const server = fakeServer()
  const one = await start(server, HERE, EMAIL_A)
  const two = await start(server, HERE, EMAIL_A)
  const owner = browser(server, ELSEWHERE)
  server.clock.ahead = 61_000
  await owner.signIn(EMAIL_A)
  const linked = await owner.post('/auth/email/link', { email: EMAIL_A })
  assert.equal(new Set([one, two, linked].map((a) => a.body.challengeId)).size, 3)
})

test('finding who already holds a code reads two keys, never the whole list', async () => {
  const items = new Map<string, unknown>()
  let listed = 0
  const ops: StorageOps = {
    get: async <T>(key: string) => structuredClone(items.get(key)) as T | undefined,
    put: async (key, value) => void items.set(key, structuredClone(value)),
    delete: async (key) => items.delete(key),
    list: async <T>({ prefix }: { prefix: string }) => {
      listed++
      return new Map([...items].filter(([key]) => key.startsWith(prefix))) as Map<string, T>
    },
  }
  const store = durableStore({
    ...ops,
    transaction: (work) => work(ops),
    getAlarm: async () => null,
    setAlarm: async () => {},
    deleteAlarm: async () => {},
  } satisfies ObjectStorage)
  const challenge = {
    email: EMAIL_A,
    owner: '',
    browser: 'b1',
    sent: true,
    codeHash: 'h',
    attempts: 0,
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    resendAt: new Date().toISOString(),
  }
  await store.transaction((tx) => tx.putChallenge('ch_1', challenge))
  const found = await store.transaction((tx) => tx.challengeOf(EMAIL_A, '', 'b1'))
  assert.deepEqual(found, ['ch_1', challenge])
  assert.equal(await store.transaction((tx) => tx.challengeOf(EMAIL_A, '', 'b2')), undefined)
  assert.equal(listed, 0)
  // Deleting an older code leaves the entry that names the newer one.
  await store.transaction((tx) => tx.putChallenge('ch_2', challenge))
  await store.transaction((tx) => tx.deleteChallenge('ch_1'))
  assert.equal((await store.transaction((tx) => tx.challengeOf(EMAIL_A, '', 'b1')))?.[0], 'ch_2')
  await store.transaction((tx) => tx.deleteChallenge('ch_2'))
  assert.deepEqual([...items.keys()], [])
})

test('cleaning removes counters and index entries once they stop mattering', async () => {
  const server = fakeServer()
  await start(server, HERE, EMAIL_A)
  await browser(server, HERE).post('/auth/email/verify', { challengeId: 'ch_none', code: '1' })
  await server.store.purge(server.now())
  assert.equal(Object.keys(server.store.data().sources).length, 2)
  assert.equal(Object.keys(server.store.data().asked).length, 1)
  await server.store.purge(server.now() + HOUR + 1000)
  const data = server.store.data()
  assert.deepEqual([data.sources, data.asked, data.challenges], [{}, {}, {}])
})

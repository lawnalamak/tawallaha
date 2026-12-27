/** Mail codes belong to the browser that asked, and survive concurrency and failed sends honestly. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browser, fakeServer, EMAIL_A, type FakeServer } from './testing'

const answer = (r: { status: number; body: { error?: string } }) => [r.status, r.body?.error]
const lastCode = (server: FakeServer) => server.mailer.sent.at(-1)!.code
const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000')

async function started(server: FakeServer) {
  const tab = browser(server)
  const { challengeId } = (await tab.post('/auth/email/start', { email: EMAIL_A })).body
  return { tab, challengeId: challengeId as string, code: lastCode(server) }
}

test('a second browser cannot try, resend or spoil the code of the first', async () => {
  const server = fakeServer()
  const owner = await started(server)
  const other = browser(server)
  const flags = (await browser(server).post('/auth/email/start', { email: 'x@demo.example' })).setCookie!
  for (const flag of ['tw_partner_flow=', 'HttpOnly', 'Secure', 'SameSite=Lax'])
    assert.ok(flags.includes(flag))
  const { challengeId } = owner
  for (let i = 0; i < 6; i++)
    assert.deepEqual(answer(await other.post('/auth/email/verify', { challengeId, code: owner.code })), [
      410,
      'code_expired',
    ])
  server.clock.ahead += 61_000
  assert.deepEqual(answer(await other.post('/auth/email/resend', { challengeId })), [
    410,
    'code_expired',
  ])
  const signed = await owner.tab.post('/auth/email/verify', { challengeId, code: owner.code })
  assert.equal(signed.body.outcome, 'signed_in')
})

test('two browsers asking for one address each get their own code', async () => {
  const server = fakeServer()
  const first = await started(server)
  const second = await started(server)
  assert.notEqual(first.challengeId, second.challengeId)
  assert.equal(server.mailer.sent.length, 2)
  for (const who of [first, second])
    assert.equal(
      (await who.tab.post('/auth/email/verify', { challengeId: who.challengeId, code: who.code }))
        .status,
      200,
    )
})

test('the hourly limit counts an address across browsers', async () => {
  const server = fakeServer()
  for (let i = 0; i < 5; i++) await started(server)
  const sixth = await browser(server).post('/auth/email/start', { email: EMAIL_A })
  assert.deepEqual(answer(sixth), [429, 'send_limit'])
  assert.equal(server.mailer.sent.length, 5)
})

test('asking twice at once sends one message', async () => {
  const server = fakeServer()
  const tab = browser(server)
  await tab.post('/auth/email/start', { email: 'first@demo.example' })
  const [a, b] = await Promise.all([
    tab.post('/auth/email/start', { email: EMAIL_A }),
    tab.post('/auth/email/start', { email: EMAIL_A }),
  ])
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.equal(a.body.challengeId, b.body.challengeId)
  assert.equal(server.mailer.sent.filter((m) => m.to === EMAIL_A).length, 1)
})

test('when the message cannot be sent, nobody waiting on it is told it was', async () => {
  const server = fakeServer()
  const tab = browser(server)
  await tab.post('/auth/email/start', { email: 'first@demo.example' })
  let fail!: (reason: Error) => void
  const held = new Promise<void>((_, reject) => (fail = reject))
  let calls = 0
  server.mailer.sendCode = () => (calls++, held)
  const both = Promise.all([
    tab.post('/auth/email/start', { email: EMAIL_A }),
    tab.post('/auth/email/start', { email: EMAIL_A }),
  ])
  while (!calls) await new Promise((done) => setTimeout(done, 1))
  await new Promise((done) => setTimeout(done, 10))
  fail(Error('mail provider down'))
  assert.deepEqual((await both).map(answer), [
    [503, 'unavailable'],
    [503, 'unavailable'],
  ])
  assert.equal(calls, 1)
  assert.equal(
    Object.values(server.store.data().challenges).filter((c) => c.email === EMAIL_A).length,
    0,
  )
})

test('a code left unsent by a stopped process is not offered as sent', async () => {
  const server = fakeServer()
  const owner = await started(server)
  const record = server.store.data().challenges[owner.challengeId]
  record.sent = false
  const again = await owner.tab.post('/auth/email/start', { email: EMAIL_A })
  assert.equal(again.status, 200)
  assert.notEqual(again.body.challengeId, owner.challengeId)
  assert.equal(server.mailer.sent.length, 2)
})

test('a failed resend withdraws the code, and a fresh start works at once', async () => {
  const server = fakeServer()
  const owner = await started(server)
  server.clock.ahead += 61_000
  server.mailer.failing = true
  const { challengeId } = owner
  assert.equal((await owner.tab.post('/auth/email/resend', { challengeId })).status, 503)
  assert.deepEqual(server.store.data().challenges, {})
  server.mailer.failing = false
  assert.equal((await owner.tab.post('/auth/email/start', { email: EMAIL_A })).status, 200)
})

test('wrong tries sent together are all counted', async () => {
  const server = fakeServer()
  const owner = await started(server)
  const { challengeId, code, tab } = owner
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      tab.post('/auth/email/verify', { challengeId, code: wrongFor(code) }),
    ),
  )
  const errors = results.map((r) => r.body.error)
  assert.equal(errors.filter((e) => e === 'wrong_code').length, 4)
  assert.equal(errors.filter((e) => e === 'too_many_attempts').length, 6)
  assert.equal((await tab.post('/auth/email/verify', { challengeId, code })).status, 429)
})

test('one right code sent many times at once opens one session', async () => {
  const server = fakeServer()
  const { challengeId, code, tab } = await started(server)
  const results = await Promise.all(
    Array.from({ length: 8 }, () => tab.post('/auth/email/verify', { challengeId, code })),
  )
  assert.equal(results.filter((r) => r.status === 200).length, 1)
  assert.equal(results.filter((r) => r.status === 410).length, 7)
  assert.equal(Object.keys(server.store.data().sessions).length, 1)
})

test('a code for signing in cannot link an address, nor the other way round', async () => {
  const server = fakeServer()
  const signed = browser(server)
  await signed.signIn(EMAIL_A)
  const link = (await signed.post('/auth/email/link', { email: 'second@demo.example' })).body
  const linkCode = lastCode(server)
  const asSignIn = await signed.post('/auth/email/verify', {
    challengeId: link.challengeId,
    code: linkCode,
  })
  assert.deepEqual(answer(asSignIn), [410, 'code_expired'])
  server.clock.ahead += 61_000
  const sign = (await signed.post('/auth/email/start', { email: 'third@demo.example' })).body
  const asLink = await signed.post('/auth/email/link/verify', {
    challengeId: sign.challengeId,
    code: lastCode(server),
  })
  assert.deepEqual(answer(asLink), [410, 'code_expired'])
})

test('a slow first delivery that fails does not withdraw the code resent after it', async () => {
  const server = fakeServer()
  const tab = browser(server)
  await tab.post('/auth/email/start', { email: 'x@demo.example' })
  const send = server.mailer.sendCode
  let fail!: () => void
  server.mailer.sendCode = () => new Promise<void>((_, reject) => (fail = () => reject(Error('late'))))
  const slow = tab.post('/auth/email/start', { email: EMAIL_A })
  while (!fail) await new Promise((done) => setImmediate(done))
  server.mailer.sendCode = send

  const [challengeId] = Object.entries(server.store.data().challenges).find(
    ([, c]) => c.email === EMAIL_A,
  )!
  server.clock.ahead += 61_000
  assert.equal((await tab.post('/auth/email/resend', { challengeId })).status, 200)
  const code = lastCode(server)
  fail()
  assert.deepEqual(answer(await slow), [503, 'unavailable'])
  assert.equal((await tab.post('/auth/email/verify', { challengeId, code })).body.outcome, 'signed_in')
})

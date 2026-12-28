import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emailChallenge, MAX_ATTEMPTS, ROUTES, workspace } from '../../../../shared/contracts/partner'
import { httpGateway } from '../data/http'
import { DEMO_EMAIL, SimulatorGateway } from '../data/simulator/gateway'
import { fails } from './helpers'

const MINUTE = 60_000
function sim() {
  let now = Date.parse('2026-12-26T09:00:00Z')
  const gateway = new SimulatorGateway({ now: () => now })
  return { gateway, pass: (ms: number) => (now += ms) }
}
const wrong = (code: string) => (code === '000000' ? '111111' : '000000')
const signup = {
  type: 'establishment',
  name: 'ورشة البريد',
  city: 'الرياض',
  service: 'نجارة',
  consent: true,
  challengeId: 'ch_1',
} as const
async function prove(gateway: SimulatorGateway, email: string) {
  const c = await gateway.emailStart(email)
  return gateway.emailVerify(c.challengeId, gateway.demoCode(c.challengeId))
}

test('a linked email signs in with its code, once, and can sign out', async () => {
  const { gateway } = sim()
  const c = await gateway.emailStart(` ${DEMO_EMAIL.toUpperCase()} `)
  emailChallenge.parse(c)
  const code = gateway.demoCode(c.challengeId)
  assert.equal(await gateway.session(), null)
  assert.deepEqual(await gateway.emailVerify(c.challengeId, code), { outcome: 'signed_in' })
  assert.equal((await gateway.session())?.businessId, 'biz_a')
  assert.equal(workspace.parse(await gateway.workspace()).loginEmail, DEMO_EMAIL)
  await gateway.signOut()
  assert.equal(await gateway.session(), null)
  await fails(() => gateway.emailVerify(c.challengeId, code), 'expired')
})

test('wrong, exhausted and expired codes never open a session', async () => {
  const { gateway, pass } = sim()
  const c = await gateway.emailStart(DEMO_EMAIL)
  const code = gateway.demoCode(c.challengeId)
  for (let i = 1; i < MAX_ATTEMPTS; i++)
    await fails(() => gateway.emailVerify(c.challengeId, wrong(code)), 'invalid')
  await fails(() => gateway.emailVerify(c.challengeId, wrong(code)), 'rate_limited')
  await fails(() => gateway.emailVerify(c.challengeId, code), 'rate_limited')

  pass(MINUTE)
  const next = await gateway.emailResend(c.challengeId)
  const fresh = gateway.demoCode(next.challengeId)
  pass(10 * MINUTE)
  await fails(() => gateway.emailVerify(next.challengeId, fresh), 'expired')
  assert.equal(await gateway.session(), null)
})

test('resending waits, replaces the old code and is limited per hour', async () => {
  const { gateway, pass } = sim()
  const c = await gateway.emailStart(DEMO_EMAIL)
  const first = gateway.demoCode(c.challengeId)
  await fails(() => gateway.emailResend(c.challengeId), 'rate_limited')
  // Asking again inside the wait does not send a second code.
  assert.equal((await gateway.emailStart(DEMO_EMAIL)).challengeId, c.challengeId)
  assert.equal(gateway.demoCode(c.challengeId), first)
  pass(MINUTE)
  await gateway.emailResend(c.challengeId)
  const second = gateway.demoCode(c.challengeId)
  if (second !== first) await fails(() => gateway.emailVerify(c.challengeId, first), 'invalid')
  for (let i = 0; i < 3; i++) {
    pass(MINUTE)
    await gateway.emailResend(c.challengeId)
  }
  pass(MINUTE)
  await fails(() => gateway.emailResend(c.challengeId), 'rate_limited')
  pass(61 * MINUTE)
  await gateway.emailResend(c.challengeId)
})

test('a proven but unknown email creates nothing until the person registers, without a phone', async () => {
  const { gateway } = sim()
  const before = gateway.demoAccounts().length
  assert.deepEqual(await prove(gateway, 'new@example.com'), { outcome: 'no_partner' })
  assert.equal(await gateway.session(), null)
  assert.equal(gateway.demoAccounts().length, before)

  const session = await gateway.emailRegister(signup, 'k1')
  assert.deepEqual(await gateway.emailRegister(signup, 'k1'), session, 'a retry is the same account')
  assert.equal(gateway.demoAccounts().length, before + 1)
  const ws = workspace.parse(await gateway.workspace())
  assert.equal(ws.business.contacts.whatsapp, '')
  assert.equal(ws.employees[0].phone, '')
  assert.equal(ws.loginEmail, 'new@example.com')
  // Identity is proven; the partner is not approved.
  assert.equal(ws.business.verification.state, 'unverified')
  assert.equal(ws.business.receiving, false)

  await gateway.signOut()
  assert.deepEqual(await prove(gateway, 'new@example.com'), { outcome: 'signed_in' })
  assert.equal(gateway.demoAccounts().length, before + 1)
})

test('registration needs a proven email that is still fresh', async () => {
  const { gateway, pass } = sim()
  await fails(() => gateway.emailRegister(signup, 'k1'), 'unauthorized')
  await prove(gateway, 'late@example.com')
  pass(16 * MINUTE)
  await fails(() => gateway.emailRegister(signup, 'k2'), 'unauthorized')
})

test('an email typed on another profile reserves nothing: its owner gets a separate account', async () => {
  const { gateway } = sim()
  // demo1@example.com is typed on a profile but was never proven as a sign-in.
  const before = gateway.demoAccounts().map((a) => a.businessId)
  assert.deepEqual(await prove(gateway, 'demo1@example.com'), { outcome: 'no_partner' })
  const session = await gateway.emailRegister(signup, 'k1')
  assert.ok(!before.includes(session.businessId))
  assert.equal(gateway.demoAccounts().length, before.length + 1)
})

test('linking an email needs a session and its own code, and cannot take a used address', async () => {
  const { gateway } = sim()
  await fails(() => gateway.linkEmailStart('me@example.com'), 'unauthorized')
  await gateway.signIn('biz_b')
  const c = await gateway.linkEmailStart('me@example.com')
  assert.equal((await gateway.workspace()).loginEmail, null)
  // A linking code cannot be used to sign in, and the other way round.
  await fails(() => gateway.emailVerify(c.challengeId, gateway.demoCode(c.challengeId)), 'expired')
  await gateway.linkEmailVerify(c.challengeId, gateway.demoCode(c.challengeId))
  assert.equal((await gateway.workspace()).loginEmail, 'me@example.com')

  const taken = await gateway.linkEmailStart(DEMO_EMAIL)
  await fails(
    () => gateway.linkEmailVerify(taken.challengeId, gateway.demoCode(taken.challengeId)),
    'conflict',
  )
  assert.equal((await gateway.workspace()).loginEmail, 'me@example.com')

  await gateway.signOut()
  await prove(gateway, 'me@example.com')
  assert.equal((await gateway.session())?.businessId, 'biz_b')
})

test('a link started by one account cannot be finished by another', async () => {
  const { gateway } = sim()
  await gateway.signIn('biz_b')
  const c = await gateway.linkEmailStart('x@example.com')
  await gateway.signOut()
  await gateway.signIn('biz_a')
  await fails(() => gateway.linkEmailVerify(c.challengeId, gateway.demoCode(c.challengeId)), 'expired')
})

test('the phone path refuses a sign-in email that already has an account', async () => {
  const { gateway } = sim()
  const { consent: _consent, challengeId: _challengeId, ...profile } = signup
  await fails(() => gateway.register({ ...profile, email: DEMO_EMAIL, phone: '0500000099' }), 'conflict')
})

test('a partner cannot change its verified WhatsApp number through a profile patch', async () => {
  const { gateway } = sim()
  await gateway.signIn('biz_a')
  const { business } = await gateway.workspace()
  await gateway.act(
    { type: 'update_business', patch: { contacts: { ...business.contacts, whatsapp: '966500009999' } } },
    'k1',
  )
  assert.equal((await gateway.workspace()).business.contacts.whatsapp, business.contacts.whatsapp)
})

const answer = (status: number, body?: string) =>
  httpGateway('https://api.test', (async () => new Response(body, { status })) as typeof fetch)

test('server mode: a missing or broken service is reported, never treated as a session', async () => {
  for (const [status, body] of [
    [404, 'not found'],
    [503, ''],
    [500, '{"error":"boom"}'],
    [200, '<!doctype html>'],
  ] as const) {
    const api = answer(status, body)
    await fails(() => api.session(), 'unavailable')
    await fails(() => api.emailStart('a@example.com'), 'unavailable')
    await fails(() => api.emailVerify('c1', '123456'), 'unavailable')
  }
  const down = httpGateway('', (async () => Promise.reject(Error('offline'))) as typeof fetch)
  await fails(() => down.emailStart('a@example.com'), 'network')
})

test('server mode: the documented routes, statuses and shapes', async () => {
  const seen: string[] = []
  const now = new Date().toISOString()
  const api = httpGateway('', (async (url, init) => {
    seen.push(`${init?.method} ${url} ${init?.body ?? ''}`)
    return Response.json({ challengeId: 'c1', expiresAt: now, resendAt: now })
  }) as typeof fetch)
  await api.emailStart('a@example.com')
  assert.equal(seen[0], `POST ${ROUTES.emailStart[1]} {"email":"a@example.com"}`)
  // A code leaking into the response is refused.
  await fails(
    () =>
      answer(200, `{"challengeId":"c","expiresAt":"${now}","resendAt":"${now}","code":"1"}`).emailStart(
        'a@b.co',
      ),
    'unavailable',
  )
  await fails(() => answer(422, '{"error":"wrong_code"}').emailVerify('c', '000000'), 'invalid')
  await fails(() => answer(410, '{"error":"code_expired"}').emailVerify('c', '000000'), 'expired')
  await fails(() => answer(429, '{"error":"resend_wait"}').emailResend('c'), 'rate_limited')
  await fails(() => answer(409, '{"error":"email_taken"}').linkEmailVerify('c', '000000'), 'conflict')
  assert.deepEqual(await answer(200, 'null').session(), null)
  assert.deepEqual(await answer(401, '').session(), null)
})

test('a linking code can only be resent by the person who asked for it', async () => {
  const { gateway, pass } = sim()
  await gateway.signIn('biz_b')
  const c = await gateway.linkEmailStart('x@example.com')
  await gateway.signOut()
  pass(MINUTE)
  await fails(() => gateway.emailResend(c.challengeId), 'expired')
  await gateway.signIn('biz_a')
  await fails(() => gateway.emailResend(c.challengeId), 'expired')
})

test('a suspended member cannot sign in by email, and is told why', async () => {
  const { gateway } = sim()
  await gateway.signIn('biz_a')
  const manager = (await gateway.workspace()).employees.find((e) => e.role === 'manager')!
  await gateway.signIn('biz_a', manager.id)
  const link = await gateway.linkEmailStart('manager@example.com')
  await gateway.linkEmailVerify(link.challengeId, gateway.demoCode(link.challengeId))
  await gateway.signIn('biz_a')
  const current = (await gateway.workspace()).employees.find((e) => e.id === manager.id)!
  await gateway.act({ type: 'save_employee', employee: { ...current, state: 'disabled' } }, 'k1')
  await gateway.signOut()
  await assert.rejects(
    () => prove(gateway, 'manager@example.com'),
    (e: Error & { code?: string }) => e.code === 'forbidden' && e.message === 'member_disabled',
  )
  assert.equal(await gateway.session(), null)
})

test('an owner without a phone can still be edited, but a new member needs one', async () => {
  const { gateway } = sim()
  await prove(gateway, 'nophone@example.com')
  await gateway.emailRegister(signup, 'k1')
  const ws = await gateway.workspace()
  assert.equal(ws.notificationPrefs.whatsapp, false)
  assert.equal(ws.notificationPrefs.email, true)
  const owner = ws.employees[0]
  await gateway.act({ type: 'save_employee', employee: { ...owner, name: 'مالك الورشة' } }, 'k2')
  assert.equal((await gateway.workspace()).employees[0].name, 'مالك الورشة')
  await assert.rejects(() =>
    gateway.act({ type: 'save_employee', employee: { ...owner, id: 'e_new', role: 'manager' } }, 'k3'),
  )
})

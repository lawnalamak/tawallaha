import { createActivity } from '../src/api/activity.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, isValidSession, type ApiErrorCode, type Resource, RESOURCE_PERMISSION } from '../../../../shared/contracts/admin/index.js'
import { DEMO_PASSWORD, DemoAdminApi } from '../src/api/demo.js'
import { httpApi } from '../src/api/http.js'

const HOUR = 3_600_000
let clock = Date.UTC(2026, 11, 26, 20)
let online = true
const make = () => {
  online = true
  return new DemoAdminApi({ now: () => clock, online: () => online, size: { users: 40, partners: 20, requests: 100 } })
}
const rejects = (p: Promise<unknown>, code: ApiErrorCode) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.code === code)
const signIn = async (api: DemoAdminApi, email = 'staff1@example.test') => {
  const { challengeId } = await api.login(email, DEMO_PASSWORD)
  return api.verifyCode(challengeId, api.demoCode(challengeId)!)
}
const wrong = (code: string) => (code === '000000' ? '000001' : '000000')

/** Every way of reading or changing data. */
const protectedCalls = (api: DemoAdminApi): Promise<unknown>[] => [
  api.session(), api.roles(), api.records(), api.overview(), api.alerts(), api.system(), api.request('R-10042'),
  api.revealContact('U-1000', 'سبب للاختبار'), api.playground('مرحبا', ['v1']),
  api.act({ action: 'request.takeover', targetId: 'R-10042', reason: 'سبب للاختبار', idempotencyKey: 'k' }),
  ...Object.keys(RESOURCE_PERMISSION).map((r) => api.list(r as Resource)),
]

test('without a session every read and write is refused', async () => {
  const api = make()
  for (const call of protectedCalls(api)) await rejects(call, 'unauthenticated')
})

test('a password alone gives no access; the second factor does', async () => {
  const api = make()
  const { challengeId } = await api.login('staff1@example.test', DEMO_PASSWORD)
  for (const call of protectedCalls(api)) await rejects(call, 'unauthenticated')
  const session = await api.verifyCode(challengeId, api.demoCode(challengeId)!)
  assert.ok(isValidSession(session, clock))
  assert.equal(session.role, 'owner')
  await api.records()
})

test('unknown accounts and wrong passwords get the same answer', async () => {
  const api = make()
  await rejects(api.login('nobody@example.test', DEMO_PASSWORD), 'bad_credentials')
  await rejects(api.login('staff1@example.test', 'wrong'), 'bad_credentials')
})

test('five wrong passwords lock the account for fifteen minutes, known or not', async () => {
  for (const email of ['staff1@example.test', 'nobody@example.test']) {
    const api = make()
    for (let i = 0; i < 4; i++) await rejects(api.login(email, 'wrong'), 'bad_credentials')
    await rejects(api.login(email, 'wrong'), 'locked')
    await rejects(api.login(email, DEMO_PASSWORD), 'locked')
  }
  const api = make()
  for (let i = 0; i < 5; i++) await api.login('staff1@example.test', 'wrong').catch(() => {})
  clock += 16 * 60_000
  await signIn(api)
})

test('guessing codes cannot be restarted forever with a known password', async () => {
  const api = make()
  const first = await api.login('staff1@example.test', DEMO_PASSWORD)
  for (let i = 0; i < 4; i++) await rejects(api.verifyCode(first.challengeId, wrong(api.demoCode(first.challengeId)!)), 'bad_code')
  await rejects(api.verifyCode(first.challengeId, wrong(api.demoCode(first.challengeId)!)), 'locked')
  await rejects(api.login('staff1@example.test', DEMO_PASSWORD), 'locked')
  await rejects(api.session(), 'unauthenticated')
})

test('a code is single-use and expires after five minutes', async () => {
  const api = make()
  const used = await api.login('staff1@example.test', DEMO_PASSWORD)
  const code = api.demoCode(used.challengeId)!
  await api.verifyCode(used.challengeId, code)
  await api.logout()
  await rejects(api.verifyCode(used.challengeId, code), 'expired')

  const late = await api.login('staff1@example.test', DEMO_PASSWORD)
  const lateCode = api.demoCode(late.challengeId)!
  clock += 5 * 60_000
  await rejects(api.verifyCode(late.challengeId, lateCode), 'expired')
})

test('logout, expiry, revocation and disabling all end the session', async () => {
  const api = make()
  await signIn(api)
  await api.logout()
  await rejects(api.records(), 'unauthenticated')

  await signIn(api)
  clock += 8 * HOUR
  await rejects(api.records(), 'unauthenticated')

  await signIn(api)
  const mine = (await api.list('sessions', { pageSize: 50 })).rows.find((s) => s.device === 'Demo browser')!
  await api.act({ action: 'session.revoke', targetId: mine.id, reason: 'سبب للاختبار', idempotencyKey: 'revoke' })
  await rejects(api.records(), 'unauthenticated')

  await signIn(api, 'staff4@example.test')
  api.demoSignIn('owner')
  const agent = api.db.staff.find((s) => s.id === 'S-4')!
  await api.act({ action: 'staff.disable', targetId: agent.id, reason: 'سبب للاختبار', idempotencyKey: 'disable', expectedVersion: agent.version })
  await api.logout()
  await rejects(api.login('staff4@example.test', DEMO_PASSWORD), 'bad_credentials')
})

test('a server that cannot be reached never signs anyone in', async () => {
  const api = make()
  online = false
  await rejects(api.session(), 'offline')
  await rejects(api.login('staff1@example.test', DEMO_PASSWORD), 'offline')
})

test('sign-ins and failures are recorded', async () => {
  const api = make()
  await api.login('staff1@example.test', 'wrong').catch(() => {})
  const { challengeId } = await api.login('staff1@example.test', DEMO_PASSWORD)
  await api.verifyCode(challengeId, wrong(api.demoCode(challengeId)!)).catch(() => {})
  await api.verifyCode(challengeId, api.demoCode(challengeId)!)
  const results = (await api.list('logins', { pageSize: 3, sort: 'at', dir: 'desc' })).rows.map((l) => l.result).sort()
  assert.deepEqual(results, ['failed', 'mfa_failed', 'ok'])
})

test('only a complete, unexpired, two-factor session opens the console', () => {
  const good = { staffId: 'S-1', name: 'n', role: 'owner', permissions: [], mfaVerified: true, expiresAt: clock + HOUR, basis: 'actual' }
  assert.ok(isValidSession(good, clock))
  for (const bad of [null, undefined, {}, '<html>', { ...good, mfaVerified: false }, { ...good, expiresAt: clock }, { ...good, expiresAt: '2999' }, { ...good, role: 'root' }, { ...good, staffId: '' }, { ...good, permissions: 'all' }])
    assert.equal(isValidSession(bad, clock), false, JSON.stringify(bad))
})

test('the server client treats HTML, unknown codes and errors as failures, never as data', async () => {
  const answer = (body: string, status: number) => httpApi('/x', async () => new Response(status === 204 ? null : body, { status }))
  await rejects(answer('<!doctype html><title>app</title>', 200).session(), 'server')
  await rejects(answer('', 502).session(), 'server')
  await rejects(answer('{}', 401).session(), 'unauthenticated')
  await rejects(answer('{"error":"bad_code"}', 401).verifyCode('c', '123456'), 'bad_code')
  await rejects(answer('{"error":"<script>"}', 500).session(), 'server')
  await rejects(answer('', 429).login('a@b.c', 'x'), 'locked')
  await answer('', 204).logout()
})

test('credentials go in the request body to the auth endpoints, never in the address', async () => {
  const seen: [string, string, unknown][] = []
  const api = httpApi('/api/admin', async (url, init) => {
    seen.push([String(url), init!.method!, init!.body])
    return Response.json({})
  })
  await api.login('a@b.c', 'secret-pass')
  await api.verifyCode('CH-1', '123456')
  assert.deepEqual(seen.map(([url, method]) => `${method} ${url}`), ['POST /api/admin/auth/login', 'POST /api/admin/auth/verify'])
  assert.match(String(seen[0]![2]), /secret-pass/)
})

test('the first request after the person did something says so, once, and only if it was answered', async () => {
  const sent: (string | undefined)[] = []
  let answer = () => Response.json({})
  const activity = createActivity()
  const api = httpApi('/api/admin', async (_, init) => {
    sent.push((init!.headers as Record<string, string>)['x-admin-activity'])
    return answer()
  }, activity)

  await api.session()
  activity.note(1_000)
  await api.session()
  await api.session()
  assert.deepEqual(sent.splice(0), [undefined, 'user', undefined])

  activity.note(2_000)
  answer = () => Response.json({ error: 'server' }, { status: 500 })
  await assert.rejects(api.session())
  answer = () => Response.json({})
  await api.alerts()
  await api.alerts()
  assert.deepEqual(sent, ['user', 'user', undefined])
})

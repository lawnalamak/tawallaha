import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, isTotpSecret, otpauthUri, ROLE_PERMISSIONS, TOTP_ISSUER, type ApiErrorCode, type Staff } from '../../../../shared/contracts/admin/index.js'
import { DEMO_PASSWORD, DemoAdminApi } from '../src/api/demo.js'
import { base32Decode, base32Encode, totp } from '../src/api/totp.js'

const HOUR = 3_600_000
const EMAIL = 'new.person@example.test'
const PASSWORD = 'fake-invite-password'
let clock = Date.UTC(2026, 11, 27)
const make = () => new DemoAdminApi({ now: () => clock, size: { users: 10, partners: 5, requests: 20 } })
const rejects = (p: Promise<unknown>, code: ApiErrorCode) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.code === code)
let key = 0
const act = (api: DemoAdminApi, action: 'staff.add' | 'staff.reinvite' | 'staff.disable', targetId: string, value?: string) =>
  api.act({ action, targetId, value, reason: 'سبب للاختبار', idempotencyKey: `i-${++key}` })
const find = async (api: DemoAdminApi, email = EMAIL) => (await api.list('staff', { pageSize: 100 })).rows.find((s: Staff) => s.email === email)!
const invited = async (role = 'support') => {
  const api = make()
  api.demoSignIn('owner')
  await act(api, 'staff.add', 'new', `موظف مدعو|${EMAIL}|${role}`)
  const record = await find(api)
  await api.logout()
  return { api, record, token: api.demoInvites()[0]!.token }
}
const activate = async (api: DemoAdminApi, token: string) => {
  const enrollment = await api.acceptInvite(token, PASSWORD)
  await api.confirmEnrollment(enrollment.enrollmentId, api.demoCode(enrollment.enrollmentId)!)
}
const signIn = async (api: DemoAdminApi, email: string, password: string) => {
  const { challengeId } = await api.login(email, password)
  return api.verifyCode(challengeId, api.demoCode(challengeId)!)
}

test('a pending invitee cannot sign in with any password', async () => {
  const { api, record } = await invited()
  assert.equal(record.invited, true)
  assert.equal(record.mfaEnrolled, false)
  assert.ok(!('phone' in record))
  await rejects(api.login(EMAIL, DEMO_PASSWORD), 'bad_credentials')
  await rejects(api.login(EMAIL, PASSWORD), 'bad_credentials')
})

test('after activation: email + own password + code, with exactly the invited role', async () => {
  const { api, token } = await invited('support')
  await activate(api, token)
  await rejects(api.session(), 'unauthenticated')
  await rejects(api.login(EMAIL, DEMO_PASSWORD), 'bad_credentials')
  const { challengeId } = await api.login(EMAIL.toUpperCase(), PASSWORD)
  await rejects(api.session(), 'unauthenticated')
  const session = await api.verifyCode(challengeId, api.demoCode(challengeId)!)
  assert.equal(session.role, 'support')
  assert.deepEqual([...session.permissions].sort(), [...ROLE_PERMISSIONS.support].sort())
})

test('activation needs an issued invitation and a long enough password', async () => {
  const { api, token } = await invited()
  await rejects(api.acceptInvite('made-up', PASSWORD), 'bad_invite')
  await rejects(api.acceptInvite('', PASSWORD), 'bad_invite')
  await rejects(api.acceptInvite(token, 'short'), 'weak_password')
})

test('a token works once', async () => {
  const { api, token } = await invited()
  await activate(api, token)
  await rejects(api.acceptInvite(token, 'another-password-1'), 'bad_invite')
  assert.deepEqual(api.demoInvites(), [])
})

test('invitations expire, including an activation in progress', async () => {
  const { api, token } = await invited()
  clock += 72 * HOUR - 60_000
  const enrollment = await api.acceptInvite(token, PASSWORD)
  clock += 2 * 60_000
  await rejects(api.confirmEnrollment(enrollment.enrollmentId, api.demoCode(enrollment.enrollmentId) ?? '000000'), 'expired')
  await rejects(api.acceptInvite(token, PASSWORD), 'bad_invite')
})

test('a new invitation revokes the old link and whatever was started with it', async () => {
  const { api, record, token } = await invited()
  const enrollment = await api.acceptInvite(token, 'stolen-link-password')
  const code = api.demoCode(enrollment.enrollmentId)!
  api.demoSignIn('owner')
  await act(api, 'staff.reinvite', record.id)
  await api.logout()
  await rejects(api.acceptInvite(token, PASSWORD), 'bad_invite')
  await rejects(api.confirmEnrollment(enrollment.enrollmentId, code), 'expired')
  await activate(api, api.demoInvites()[0]!.token)
  await signIn(api, EMAIL, PASSWORD)
})

test('disabling the invitee cancels the invitation', async () => {
  const { api, record, token } = await invited()
  api.demoSignIn('owner')
  await act(api, 'staff.disable', record.id)
  await rejects(act(api, 'staff.reinvite', record.id), 'invalid')
  await api.logout()
  await rejects(api.acceptInvite(token, PASSWORD), 'bad_invite')
})

test('five wrong enrolment codes end that attempt', async () => {
  const { api, token } = await invited()
  const enrollment = await api.acceptInvite(token, PASSWORD)
  const code = api.demoCode(enrollment.enrollmentId)!
  const wrong = code === '000000' ? '000001' : '000000'
  for (let i = 0; i < 4; i++) await rejects(api.confirmEnrollment(enrollment.enrollmentId, wrong), 'bad_code')
  await rejects(api.confirmEnrollment(enrollment.enrollmentId, wrong), 'expired')
  await rejects(api.confirmEnrollment(enrollment.enrollmentId, code), 'expired')
  await rejects(api.login(EMAIL, PASSWORD), 'bad_credentials')
})

test('only the owner can invite; emails are unique whatever their case', async () => {
  const api = make()
  for (const role of ['general_manager', 'ops_manager', 'support', 'viewer'] as const) {
    api.demoSignIn(role)
    await rejects(act(api, 'staff.add', 'new', `x|x@example.test|viewer`), 'forbidden')
    await rejects(act(api, 'staff.reinvite', 'S-1'), 'forbidden')
  }
  api.demoSignIn('owner')
  await rejects(act(api, 'staff.add', 'new', 'x|STAFF2@Example.Test|viewer'), 'invalid')
  await rejects(act(api, 'staff.add', 'new', 'x|0500000000|viewer'), 'invalid')
  await rejects(act(api, 'staff.add', 'new', 'x|x@example.test|root'), 'invalid')
})

test('the demo code generator matches the RFC 6238 SHA-1 vectors', async () => {
  const secret = base32Encode(new TextEncoder().encode('12345678901234567890'))
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  assert.equal(new TextDecoder().decode(base32Decode(secret)), '12345678901234567890')
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']] as const) {
    assert.equal(await totp(secret, seconds * 1000), code)
  }
})

test('each activation gets its own secret, and a code from it activates the account once', async () => {
  const { api, token } = await invited()
  const first = await api.acceptInvite(token, PASSWORD)
  assert.ok(isTotpSecret(first.secret))
  const second = await api.acceptInvite(token, PASSWORD)
  assert.notEqual(second.secret, first.secret)
  await rejects(api.confirmEnrollment(first.enrollmentId, await totp(first.secret, clock)), 'expired')
  await api.confirmEnrollment(second.enrollmentId, await totp(second.secret, clock))
  await rejects(api.acceptInvite(token, PASSWORD), 'bad_invite')
  await rejects(api.confirmEnrollment(second.enrollmentId, await totp(second.secret, clock)), 'expired')
  api.demoSignIn('owner')
  const everything = JSON.stringify([(await api.list('staff', { pageSize: 100 })).rows, (await api.list('audit', { pageSize: 100 })).rows])
  for (const secret of [first.secret, second.secret]) assert.ok(!everything.includes(secret))
})

test('two confirmations at the same moment activate only once', async () => {
  const { api, token } = await invited()
  const enrollment = await api.acceptInvite(token, PASSWORD)
  const code = await totp(enrollment.secret, clock)
  const results = await Promise.allSettled([api.confirmEnrollment(enrollment.enrollmentId, code), api.confirmEnrollment(enrollment.enrollmentId, code)])
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
})

test('a cancelled or expired secret cannot be used, and the invitation itself stays valid', async () => {
  const { api, token } = await invited()
  const cancelled = await api.acceptInvite(token, PASSWORD)
  await api.cancelEnrollment(cancelled.enrollmentId)
  await api.cancelEnrollment('EN-unknown')
  assert.equal(api.demoCode(cancelled.enrollmentId), undefined)
  await rejects(api.confirmEnrollment(cancelled.enrollmentId, await totp(cancelled.secret, clock)), 'expired')
  const expired = await api.acceptInvite(token, PASSWORD)
  clock += 6 * 60_000
  await rejects(api.confirmEnrollment(expired.enrollmentId, await totp(expired.secret, clock)), 'expired')
  assert.equal(api.demoCode(expired.enrollmentId), undefined)
  await activate(api, token)
})

test('the second factor cannot be skipped', async () => {
  const { api, token } = await invited()
  const enrollment = await api.acceptInvite(token, PASSWORD)
  await rejects(api.confirmEnrollment(enrollment.enrollmentId, ''), 'bad_code')
  await rejects(api.login(EMAIL, PASSWORD), 'bad_credentials')
})

test('the QR text names the account and the issuer', () => {
  const uri = new URL(otpauthUri(EMAIL, 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'))
  assert.equal(decodeURIComponent(uri.pathname), `/Tawallaha Admin:${EMAIL}`)
  assert.equal(uri.searchParams.get('issuer'), TOTP_ISSUER)
  assert.equal(uri.searchParams.get('secret'), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')
})

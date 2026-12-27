import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTotpSecret } from '../../../../../shared/contracts/admin/index.js'
import { totp } from '../../src/api/totp.js'
import { createOwnerInvite } from '../invites.js'
import { harness, HOUR, MINUTE, ORIGIN, PASSWORD } from './harness.js'

let keys = 0
const action = (name: string, targetId: string, value?: string) => ({ action: name, targetId, value, reason: 'fixture reason', idempotencyKey: `i${++keys}` })
const linkToken = (link: string) => link.slice(`${ORIGIN}/admin/#/invite/`.length)

async function setup() {
  const h = await harness()
  await h.addStaff('owner', 'owner')
  const owner = await h.signIn('owner')
  const staff = async (email: string) => (await owner.post('/list/staff', { q: email })).body.rows[0]
  const invite = async (email = 'new@example.test', role = 'viewer') => {
    const reply = await owner.post('/actions', action('staff.add', 'new', `New Person|${email}|${role}`))
    assert.equal(reply.status, 200)
    return { token: linkToken(h.outbox.at(-1)!.link), id: (await staff(email)).id as string, reply }
  }
  const accept = (token: string, password = PASSWORD) => h.client().post('/auth/invite/accept', { token, password })
  const confirm = async (enrollment: { enrollmentId: string; secret: string }, code?: string) =>
    h.client().post('/auth/invite/confirm', { enrollmentId: enrollment.enrollmentId, code: code ?? (await totp(enrollment.secret, h.clock.now)) })
  return { ...h, owner, staff, invite, accept, confirm }
}

test('an invitation goes to the address only and is never returned or stored readable', async () => {
  const h = await setup()
  const { token, reply } = await h.invite('New@Example.Test')
  assert.equal(h.outbox[0]!.email, 'new@example.test')
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(h.outbox[0]!.expiresAt, h.clock.now + 72 * HOUR)
  assert.deepEqual(reply.body, { replayed: false })
  assert.ok(!(await h.dump()).includes(token))
  const record = await h.staff('new@example.test')
  assert.deepEqual([record.invited, record.mfaEnrolled, record.active, record.lastLoginAt], [true, false, true, 0])
})

test('bad addresses, roles and duplicates create no account', async () => {
  const h = await setup()
  await h.invite()
  for (const value of ['|a@example.test|viewer', 'A|not-an-email|viewer', 'A|a@example.test|root', 'A|NEW@example.test|viewer', 'A', undefined]) {
    const reply = await h.owner.post('/actions', action('staff.add', 'new', value))
    assert.deepEqual([reply.status, reply.body.error], [400, 'invalid'], value)
  }
  assert.equal(h.outbox.length, 1)
})

test('without a way to send the link, or when sending fails, no account is created', async () => {
  for (const invites of [undefined, { send: async () => { throw new Error('mail is down') } }]) {
    const h = await harness({ invites })
    await h.addStaff('owner', 'owner')
    const owner = await h.signIn('owner')
    const input = action('staff.add', 'new', 'A|a@example.test|viewer')
    const reply = await owner.post('/actions', input)
    assert.deepEqual([reply.status, reply.body.error], [500, 'server'])
    assert.equal((await owner.post('/list/staff')).body.total, 1)
    // The same key is not remembered as done, so it can be tried again.
    assert.equal((await owner.post('/actions', input)).status, 500)
  }
})

test('a send that fails late never removes an account already activated with that link', async () => {
  let activate = async (_link: string) => {}
  const h = await harness({ invites: { send: async (m) => { await activate(m.link); throw new Error('timed out after delivery') } } })
  await h.addStaff('owner', 'owner')
  const owner = await h.signIn('owner')
  activate = async (link) => {
    const pending = (await h.client().post('/auth/invite/accept', { token: linkToken(link), password: PASSWORD })).body
    await h.client().post('/auth/invite/confirm', { enrollmentId: pending.enrollmentId, code: await totp(pending.secret, h.clock.now) })
  }
  assert.equal((await owner.post('/actions', action('staff.add', 'new', 'A|a@example.test|viewer'))).status, 500)
  const rows = (await owner.post('/list/staff', { q: 'a@example.test' })).body.rows
  assert.deepEqual(rows.map((r: any) => r.invited), [false])
})

test('activation needs the code, grants no session, and the account then signs in with both factors', async () => {
  const h = await setup()
  const { token } = await h.invite()
  const accepted = await h.accept(token)
  assert.equal(accepted.status, 200)
  assert.equal(accepted.headers.get('set-cookie'), null)
  assert.equal(accepted.headers.get('cache-control'), 'no-store')
  const { enrollmentId, email, secret, expiresInSeconds } = accepted.body
  assert.deepEqual([email, expiresInSeconds, isTotpSecret(secret)], ['new@example.test', 300, true])
  assert.ok(!(await h.dump()).includes(secret))
  assert.equal((await h.staff(email)).invited, true)
  assert.equal((await h.client().post('/auth/login', { email, password: PASSWORD })).status, 401)

  const done = await h.confirm({ enrollmentId, secret })
  assert.equal(done.status, 204)
  assert.equal(done.headers.get('set-cookie'), null)
  const record = await h.staff(email)
  assert.deepEqual([record.invited, record.mfaEnrolled], [false, true])
  const left = await h.store.transaction(async (tx) => [await tx.entries('invites'), await tx.entries('enrollments')])
  assert.deepEqual(left, [[], []])

  const c = h.client()
  const login = await c.post('/auth/login', { email, password: PASSWORD })
  // The activation code is already used.
  const replay = await c.post('/auth/verify', { challengeId: login.body.challengeId, code: await totp(secret, h.clock.now) })
  assert.equal(replay.body.error, 'bad_code')
  h.clock.now += 30_000
  const verified = await c.post('/auth/verify', { challengeId: login.body.challengeId, code: await totp(secret, h.clock.now) })
  assert.deepEqual([verified.status, verified.body.role], [200, 'viewer'])

  const audit = (await h.owner.post('/list/audit', { sort: 'at', dir: 'asc' })).body.rows
  assert.deepEqual(audit.map((a: any) => a.action).sort(), ['staff.activate', 'staff.add'])
})

test('used, expired, unknown and replaced links answer alike', async () => {
  const h = await setup()
  const used = await h.invite()
  const pending = (await h.accept(used.token)).body
  assert.equal((await h.confirm(pending)).status, 204)

  const replaced = await h.invite('two@example.test')
  const started = (await h.accept(replaced.token)).body
  assert.equal((await h.owner.post('/actions', action('staff.reinvite', replaced.id))).status, 200)
  const renewed = linkToken(h.outbox.at(-1)!.link)
  assert.equal((await h.confirm(started)).body.error, 'expired')
  assert.equal((await h.owner.post('/actions', action('staff.reinvite', 'owner'))).status, 400)

  for (const token of [used.token, replaced.token, 'A'.repeat(43), '']) {
    const reply = await h.accept(token)
    assert.deepEqual([reply.status, reply.body], [400, { error: 'bad_invite' }], token.slice(0, 8))
  }
  h.clock.now += 72 * HOUR
  assert.deepEqual((await h.accept(renewed)).body, { error: 'bad_invite' })
})

test('disabling an invited person cancels the link and the started activation', async () => {
  const h = await setup()
  const { token, id } = await h.invite()
  const pending = (await h.accept(token)).body
  assert.equal((await h.owner.post('/actions', action('staff.disable', id))).status, 200)
  assert.equal((await h.confirm(pending)).body.error, 'expired')
  assert.equal((await h.accept(token)).body.error, 'bad_invite')
  assert.equal((await h.owner.post('/actions', action('staff.reinvite', id))).status, 400)
})

test('weak passwords are refused and one secret is pending at a time', async () => {
  const h = await setup()
  const { token } = await h.invite()
  for (const password of ['short pass', 'password1234', 'x'.repeat(1025)])
    assert.deepEqual((await h.accept(token, password)).body, { error: 'weak_password' })
  const first = (await h.accept(token)).body
  const second = (await h.accept(token)).body
  assert.notEqual(first.secret, second.secret)
  assert.equal((await h.confirm(first)).body.error, 'expired')
  assert.equal((await h.confirm(second)).status, 204)
})

test('five wrong codes or five minutes end an activation but keep the invitation', async () => {
  const h = await setup()
  const { token } = await h.invite()
  const first = (await h.accept(token)).body
  const errors = []
  for (let i = 0; i < 5; i++) errors.push((await h.confirm(first, '000000')).body.error)
  assert.deepEqual(errors, ['bad_code', 'bad_code', 'bad_code', 'bad_code', 'expired'])
  assert.equal((await h.confirm(first)).body.error, 'expired')
  const second = (await h.accept(token)).body
  h.clock.now += 5 * MINUTE
  assert.equal((await h.confirm(second)).body.error, 'expired')
  assert.equal((await h.confirm((await h.accept(token)).body)).status, 204)
})

test('cancelling drops the secret but not the invitation', async () => {
  const h = await setup()
  const { token } = await h.invite()
  const pending = (await h.accept(token)).body
  for (const enrollmentId of [pending.enrollmentId, pending.enrollmentId, 'EN-unknown'])
    assert.equal((await h.client().post('/auth/invite/cancel', { enrollmentId })).status, 204)
  assert.equal((await h.confirm(pending)).body.error, 'expired')
  assert.equal((await h.accept(token)).status, 200)
})

test('two confirmations at once activate the account once', async () => {
  const h = await setup()
  const { token } = await h.invite()
  const pending = (await h.accept(token)).body
  const replies = await Promise.all([h.confirm(pending), h.confirm(pending)])
  assert.deepEqual(replies.map((r) => r.status).sort(), [204, 401])
  const audit = (await h.owner.post('/list/audit')).body.rows
  assert.equal(audit.filter((a: any) => a.action === 'staff.activate').length, 1)
})

test('guessing invitation links from one address is limited', async () => {
  const h = await setup()
  const c = h.client('203.0.113.9')
  let last = 0
  for (let i = 0; i < 31; i++) last = (await c.post('/auth/invite/accept', { token: `guess-${i}`, password: PASSWORD })).status
  assert.equal(last, 429)
})

test('the first owner is invited by an operator, only while there is no owner', async () => {
  const h = await harness()
  const options = { store: h.store, verifier: h.verifier, origin: ORIGIN, clientIp: () => '', now: () => h.clock.now, invites: { send: async (m: any) => void h.outbox.push(m) } }
  await createOwnerInvite(options, { name: 'First Owner', email: 'First@Example.Test' })
  // Not activated yet, so it can be sent again; the earlier link stops working.
  await createOwnerInvite(options, { name: 'First Owner', email: 'first@example.test' })
  const [old, current] = h.outbox.map((m) => linkToken(m.link))
  assert.equal((await h.client().post('/auth/invite/accept', { token: old, password: PASSWORD })).status, 400)
  const pending = (await h.client().post('/auth/invite/accept', { token: current, password: PASSWORD })).body
  assert.equal((await h.client().post('/auth/invite/confirm', { enrollmentId: pending.enrollmentId, code: await totp(pending.secret, h.clock.now) })).status, 204)
  await assert.rejects(createOwnerInvite(options, { name: 'Second', email: 'second@example.test' }), /conflict/)
  assert.equal(h.outbox.length, 2)
})

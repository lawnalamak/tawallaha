import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACTIONS, ApiError, ATTENTION, can, RESOURCE_PERMISSION, ROLES, type ActionInput, type ActionName, type ApiErrorCode, type Resource } from '../../../../shared/contracts/admin/index.js'
import { DemoAdminApi } from '../src/api/demo.js'
import { rowsOf } from '../src/lib/metrics.js'

const NOW = Date.UTC(2026, 11, 26, 20)
const make = (online = () => true) => {
  const api = new DemoAdminApi({ now: () => NOW, size: { users: 80, partners: 40, requests: 600 }, online })
  api.demoSignIn('owner')
  return api
}
let n = 0
const input = (action: ActionName, targetId: string, extra: Partial<ActionInput> = {}): ActionInput => ({ action, targetId, reason: 'سبب للاختبار', idempotencyKey: `k${++n}`, ...extra })
const rejects = (p: Promise<unknown>, code: ApiErrorCode) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.code === code)

test('every role is limited to its own resources', async () => {
  const api = make()
  for (const role of ROLES) {
    api.demoSignIn(role)
    for (const [resource, permission] of Object.entries(RESOURCE_PERMISSION)) {
      const call = api.list(resource as Resource)
      if (can(role, permission)) await call
      else await rejects(call, 'forbidden')
    }
  }
})

test('every action is denied without its permission, and the denial is audited', async () => {
  const api = make()
  for (const role of ROLES)
    for (const [action, permission] of Object.entries(ACTIONS)) {
      if (can(role, permission)) continue
      api.demoSignIn(role)
      await rejects(api.act(input(action as ActionName, 'x')), 'forbidden')
    }
  api.demoSignIn('owner')
  const audit = await api.list('audit', { pageSize: 5 })
  assert.equal(audit.rows[0]!.result, 'denied')
})

test('contacts are masked, hidden values cannot be searched, and reveal is gated and logged', async () => {
  const api = make()
  const raw = api.db.users[0]!
  const row = (await api.list('users', { filters: { id: raw.id } })).rows[0]!
  assert.notEqual(row.phone, raw.phone)
  assert.equal((await api.list('users', { q: raw.phone })).total, 0)
  assert.deepEqual(Object.keys(rowsOf((await api.records()).users)[0]!).sort(), ['createdAt', 'id'])
  api.demoSignIn('ops_agent')
  await rejects(api.revealContact(raw.id, 'سبب للاختبار'), 'forbidden')
  api.demoSignIn('support', false)
  await rejects(api.revealContact(raw.id, 'سبب للاختبار'), 'mfa_required')
  api.demoSignIn('support')
  await rejects(api.revealContact(raw.id, ''), 'invalid')
  assert.equal((await api.revealContact(raw.id, 'طلب العميل')).phone, raw.phone)
  api.demoSignIn('owner')
  assert.equal((await api.list('audit', { filters: { action: 'pii.reveal' } })).total, 1)
})

test('costs are withheld from roles without finance access', async () => {
  const api = make()
  api.demoSignIn('ops_manager')
  const snap = await api.records()
  assert.deepEqual(snap.costs, { state: 'forbidden' })
  assert.ok(rowsOf(snap.requests).every((r) => !('costUsd' in r) && !('need' in r)))
  assert.deepEqual((await api.request(api.db.requests[0]!.id)).costs, [])
  api.demoSignIn('finance')
  const limited = await api.records()
  assert.deepEqual(limited.messages, { state: 'forbidden' })
  assert.deepEqual(limited.aiCalls, { state: 'forbidden' })
  assert.ok(rowsOf(limited.costs).length > 0)
  assert.doesNotMatch(JSON.stringify(await api.overview()), /userId|"id"|U-\d|R-\d/)
})

test('the same idempotency key executes once; a reused key with another target is refused', async () => {
  const api = make()
  const [a, b] = api.db.requests.filter((r) => ATTENTION.includes(r.status))
  const first = input('request.takeover', a!.id, { expectedVersion: a!.version })
  assert.deepEqual(await api.act(first), { replayed: false })
  const version = a!.version
  assert.deepEqual(await api.act(first), { replayed: true })
  assert.equal(a!.version, version)
  await rejects(api.act({ ...first, targetId: b!.id }), 'conflict')
})

test('stale versions conflict instead of overwriting', async () => {
  const api = make()
  const req = api.db.requests.find((r) => ATTENTION.includes(r.status))!
  const seen = req.version
  await api.act(input('request.takeover', req.id, { expectedVersion: seen }))
  await rejects(api.act(input('request.cancel', req.id, { expectedVersion: seen })), 'conflict')
})

test('retry is refused while delivery is unconfirmed and after three attempts', async () => {
  const api = make()
  const req = api.db.requests.find((r) => ATTENTION.includes(r.status))!
  const out = api.db.messages.find((m) => m.requestId === req.id && m.direction === 'out')!
  out.status = 'accepted'
  await rejects(api.act(input('request.retry', req.id)), 'unsafe_retry')
  out.status = 'failed'
  for (let i = 0; i < 3; i++) {
    req.status = 'stuck'
    await api.act(input('request.retry', req.id))
  }
  req.status = 'stuck'
  await rejects(api.act(input('request.retry', req.id)), 'unsafe_retry')
})

test('owner cannot be locked out and staff management cannot be delegated', async () => {
  const api = make()
  await rejects(api.act(input('staff.disable', 'S-1')), 'invalid')
  await rejects(api.act(input('role.setPermission', 'viewer', { value: 'staff.manage:on' })), 'invalid')
  await rejects(api.act(input('role.setPermission', 'owner', { value: 'audit.view:off' })), 'invalid')
  await api.act(input('role.setPermission', 'viewer', { value: 'support.view:on' }))
  api.demoSignIn('viewer')
  await api.list('tickets')
})

test('privacy deletion needs a pending request and removes contact data', async () => {
  const api = make()
  const user = api.db.users[0]!
  user.status = 'active'
  await rejects(api.act(input('user.delete', user.id)), 'invalid')
  user.status = 'deletion_requested'
  await api.act(input('user.delete', user.id))
  assert.equal(user.phone, '')
  assert.equal(user.status, 'deleted')
})

test('playground is simulated and offline calls fail without side effects', async () => {
  let online = true
  const api = make(() => online)
  assert.ok((await api.playground('كم السعر', ['v1', 'v2'])).every((r) => r.simulated))
  online = false
  const req = api.db.requests.find((r) => ATTENTION.includes(r.status))!
  const action = input('request.takeover', req.id)
  await rejects(api.act(action), 'offline')
  assert.equal(req.version, 1)
  online = true
  assert.deepEqual(await api.act(action), { replayed: false })
})

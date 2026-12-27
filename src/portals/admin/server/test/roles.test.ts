import assert from 'node:assert/strict'
import { test } from 'node:test'
import { can, OWNER_ONLY, PERMISSIONS, ROLE_PERMISSIONS, ROLES, type Permission } from '../../../../../shared/contracts/admin/index.js'
import { harness } from './harness.js'

/** What each route needs, and what an allowed caller gets back (404: known route, not built; 503: no source here). */
const ROUTES: [method: 'get' | 'post', path: string, needs: Permission, allowed: number][] = [
  ['get', '/roles', 'staff.view', 200], ['post', '/list/staff', 'staff.view', 200], ['post', '/list/sessions', 'staff.view', 200],
  ['post', '/list/logins', 'staff.view', 200], ['post', '/list/audit', 'audit.view', 200],
  ['get', '/snapshot', 'dashboard.view', 200], ['get', '/alerts', 'dashboard.view', 404], ['get', '/system', 'system.view', 404],
  ['get', '/requests/R-1', 'requests.view', 503], ['post', '/list/requests', 'requests.view', 503], ['post', '/list/users', 'users.view', 503],
  ['post', '/list/partners', 'partners.view', 503], ['post', '/list/messages', 'comms.view', 404], ['post', '/list/aiCalls', 'ai.view', 404],
  ['post', '/list/tickets', 'support.view', 404], ['post', '/list/costs', 'finance.view', 404], ['post', '/list/budgets', 'finance.view', 404],
  ['post', '/users/U-1/reveal', 'pii.reveal', 404], ['post', '/ai/playground', 'ai.playground', 404],
]

let keys = 0
const action = (name: string, targetId: string, value?: string, extra: object = {}) =>
  ({ action: name, targetId, value, reason: 'fixture reason', idempotencyKey: `k${++keys}`, ...extra })

async function setup() {
  const h = await harness()
  await h.addStaff('owner', 'owner')
  for (const role of ROLES) if (role !== 'owner') await h.addStaff(role, role)
  const owner = await h.signIn('owner')
  const rows = async (resource: string) => (await owner.post(`/list/${resource}`, { pageSize: 200 })).body.rows as any[]
  return { ...h, owner, rows }
}

test('every role reaches exactly the routes its permissions name', async () => {
  const h = await setup()
  for (const role of ROLES) {
    const c = role === 'owner' ? h.owner : await h.signIn(role)
    assert.deepEqual(c.session.permissions, ROLE_PERMISSIONS[role], role)
    for (const [method, path, needs, allowed] of ROUTES) {
      const reply = await c[method](path)
      assert.equal(reply.status, can(role, needs) ? allowed : 403, `${role} ${path}`)
    }
  }
})

test('only the owner manages staff; refusals change nothing and are audited', async () => {
  const h = await setup()
  const manager = await h.signIn('general_manager')
  const attempts = [
    action('staff.add', 'new', 'Intruder|intruder@example.test|owner'), action('staff.setRole', 'viewer', 'owner'),
    action('staff.disable', 'owner'), action('session.revoke', h.owner.session.staffId), action('role.setPermission', 'viewer', 'staff.view:on'),
  ]
  for (const input of attempts) {
    const reply = await manager.post('/actions', input)
    assert.deepEqual([reply.status, reply.body.error], [403, 'forbidden'], input.action)
  }
  const staff = await h.rows('staff')
  assert.equal(staff.length, ROLES.length)
  assert.equal(staff.find((s) => s.id === 'viewer').role, 'viewer')
  assert.equal(h.outbox.length, 0)
  const audit = await h.rows('audit')
  assert.equal(audit.length, attempts.length)
  assert.ok(audit.every((a) => a.result === 'denied' && a.actorId === 'general_manager' && a.role === 'general_manager'))
})

test('staff records never carry a password, secret or digest', async () => {
  const h = await setup()
  const rows = await h.rows('staff')
  assert.deepEqual(Object.keys(rows[0]).sort(), ['active', 'email', 'id', 'invited', 'lastLoginAt', 'mfaEnrolled', 'name', 'role', 'version'])
  const sessions = await h.rows('sessions')
  assert.deepEqual(Object.keys(sessions[0]).sort(), ['device', 'id', 'ip', 'staffId', 'startedAt'])
  // Nor can a hidden field be probed through search or filters.
  assert.equal((await h.owner.post('/list/staff', { q: 'scrypt' })).body.total, 0)
  assert.equal((await h.owner.post('/list/staff', { filters: { passwordHash: 'x' } })).body.total, 0)
  assert.equal((await h.owner.post('/list/staff', { filters: { role: 5 } })).status, 400)
})

test('a role change signs the person out and applies the new role', async () => {
  const h = await setup()
  const viewer = await h.signIn('viewer')
  assert.equal((await h.owner.post('/actions', action('staff.setRole', 'viewer', 'finance', { expectedVersion: 1 }))).status, 200)
  assert.equal((await viewer.get('/session')).status, 401)
  const again = await h.signIn('viewer')
  assert.equal(again.session.role, 'finance')
  assert.equal((await again.post('/list/costs')).status, 404)
})

test('disabling and session revocation take effect on the next request', async () => {
  const h = await setup()
  const viewer = await h.signIn('viewer')
  const quality = await h.signIn('quality')
  const [mine] = (await h.rows('sessions')).filter((s) => s.staffId === 'quality')
  assert.equal((await h.owner.post('/actions', action('session.revoke', mine.id))).status, 200)
  assert.equal((await quality.get('/session')).status, 401)
  assert.equal((await viewer.get('/session')).status, 200)
  assert.equal((await h.owner.post('/actions', action('staff.disable', 'viewer'))).status, 200)
  assert.equal((await viewer.get('/session')).status, 401)
  assert.equal((await h.client().post('/auth/login', { email: h.emailOf('viewer'), password: 'fixture horse battery' })).status, 401)
  assert.equal((await h.owner.post('/actions', action('session.revoke', 'S-unknown'))).status, 404)
})

test('nobody changes their own account, and one owner always remains', async () => {
  const h = await setup()
  for (const input of [action('staff.disable', 'owner'), action('staff.setRole', 'owner', 'viewer')]) {
    const reply = await h.owner.post('/actions', input)
    assert.deepEqual([reply.status, reply.body.error], [400, 'invalid'], input.action)
  }
  // Two owners demoting each other at the same moment cannot leave none.
  await h.addStaff('second', 'owner')
  const second = await h.signIn('second')
  const replies = await Promise.all([
    h.owner.post('/actions', action('staff.setRole', 'second', 'viewer')),
    second.post('/actions', action('staff.setRole', 'owner', 'viewer')),
  ])
  assert.deepEqual(replies.map((r) => r.status === 200).sort(), [false, true])
  const owners = await h.store.transaction(async (tx) => (await tx.entries('staff')).filter(([, s]) => s.role === 'owner' && s.active))
  assert.equal(owners.length, 1)
})

test('role permissions can be changed, but never the owner role or owner-only permissions', async () => {
  const h = await setup()
  const viewer = await h.signIn('viewer')
  assert.equal((await viewer.post('/list/audit')).status, 403)
  assert.equal((await h.owner.post('/actions', action('role.setPermission', 'viewer', 'audit.view:on'))).status, 200)
  assert.equal((await viewer.post('/list/audit')).status, 200)
  assert.ok((await viewer.get('/session')).body.permissions.includes('audit.view'))
  assert.ok((await h.owner.get('/roles')).body.viewer.includes('audit.view'))
  assert.equal((await h.owner.post('/actions', action('role.setPermission', 'viewer', 'audit.view:off'))).status, 200)
  assert.equal((await viewer.post('/list/audit')).status, 403)

  const forbidden = [['owner', 'audit.view:off'], ['viewer', `${OWNER_ONLY[0]}:on`], ['viewer', 'nope:on'], ['viewer', 'audit.view:maybe'], ['nobody', 'audit.view:on']]
  for (const [role, value] of forbidden) assert.equal((await h.owner.post('/actions', action('role.setPermission', role!, value))).status, 400, `${role} ${value}`)
  assert.ok(PERMISSIONS.every((p) => h.owner.session.permissions.includes(p)))
})

test('a repeated key replays without acting, and cannot be reused for something else', async () => {
  const h = await setup()
  const input = action('staff.disable', 'viewer')
  assert.deepEqual((await h.owner.post('/actions', input)).body, { replayed: false })
  assert.deepEqual((await h.owner.post('/actions', input)).body, { replayed: true })
  assert.equal((await h.rows('staff')).find((s) => s.id === 'viewer').version, 2)
  const reused = await h.owner.post('/actions', { ...input, targetId: 'quality' })
  assert.deepEqual([reused.status, reused.body.error], [409, 'conflict'])
  const stale = await h.owner.post('/actions', action('staff.disable', 'quality', undefined, { expectedVersion: 9 }))
  assert.equal(stale.status, 409)
  assert.deepEqual((await h.rows('audit')).map((a) => a.result).sort(), ['ok', 'rejected', 'rejected'])
})

test('actions need a reason and a key; actions without a data source do nothing', async () => {
  const h = await setup()
  const short = await h.owner.post('/actions', action('staff.disable', 'viewer', undefined, { reason: '  no ' }))
  assert.equal(short.status, 400)
  assert.equal((await h.owner.post('/actions', action('staff.disable', 'viewer', undefined, { idempotencyKey: '' }))).status, 400)
  assert.equal((await h.owner.post('/actions', { action: 'staff.disable' })).status, 400)
  assert.equal((await h.owner.post('/actions', action('constructor', 'viewer'))).status, 403)
  const unbuilt = await h.owner.post('/actions', action('request.cancel', 'R-1'))
  assert.deepEqual([unbuilt.status, unbuilt.body.error], [404, 'not_found'])
  const viewer = await h.signIn('viewer')
  assert.equal((await viewer.post('/actions', action('request.cancel', 'R-1'))).status, 403)
  assert.equal((await h.rows('staff')).find((s) => s.id === 'viewer').active, true)
})

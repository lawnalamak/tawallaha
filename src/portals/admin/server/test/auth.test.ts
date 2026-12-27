import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isValidSession, ROLE_PERMISSIONS } from '../../../../../shared/contracts/admin/index.js'
import { harness, HOUR, MINUTE, PASSWORD } from './harness.js'

const PROTECTED: [method: 'get' | 'post', path: string][] = [
  ['get', '/session'], ['get', '/roles'], ['get', '/snapshot'], ['get', '/alerts'], ['get', '/system'], ['get', '/requests/R-1'],
  ['post', '/list/staff'], ['post', '/list/sessions'], ['post', '/list/logins'], ['post', '/list/audit'], ['post', '/list/users'],
  ['post', '/actions'], ['post', '/users/U-1/reveal'], ['post', '/ai/playground'], ['get', '/anything-else'],
]

async function setup() {
  const h = await harness()
  await h.addStaff('owner', 'owner')
  await h.addStaff('viewer', 'viewer')
  const login = (id = 'owner', password = PASSWORD, using = h.client()) =>
    using.post('/auth/login', { email: h.emailOf(id), password })
  return { ...h, login }
}

test('a correct password alone opens nothing', async () => {
  const h = await setup()
  const c = h.client()
  const login = await h.login('owner', PASSWORD, c)
  assert.equal(login.status, 200)
  assert.deepEqual(Object.keys(login.body).sort(), ['challengeId', 'expiresAt'])
  assert.equal(login.body.expiresAt, h.clock.now + 5 * MINUTE)
  assert.equal(login.headers.get('set-cookie'), null)
  // Neither without a cookie nor with the challenge offered as one.
  for (const cookie of ['', `__Host-admin_session=${login.body.challengeId}`]) {
    for (const [method, path] of PROTECTED) {
      c.cookie = cookie
      const reply = await c[method](path)
      assert.equal(reply.status, 401, `${method} ${path}`)
      assert.deepEqual(reply.body, { error: 'unauthenticated' })
    }
  }
})

test('the second factor opens a session with a strict cookie that is stored only as a digest', async () => {
  const h = await setup()
  const c = h.client()
  const { body } = await h.login('owner', PASSWORD, c)
  const reply = await c.post('/auth/verify', { challengeId: body.challengeId, code: await h.code('owner') })
  assert.equal(reply.status, 200)
  assert.ok(isValidSession(reply.body, h.clock.now))
  assert.deepEqual(reply.body, {
    staffId: 'owner', name: 'Fixture owner', role: 'owner', permissions: ROLE_PERMISSIONS.owner,
    mfaVerified: true, expiresAt: h.clock.now + 8 * HOUR, basis: 'demo',
    unavailable: {
      requests: 'not_connected', urgent: 'not_connected', users: 'not_connected', partners: 'not_connected', ai: 'not_built',
      comms: 'not_built', finance: 'not_built', support: 'not_built', system: 'not_built', coverage: 'not_built', recordActions: 'not_built', reveal: 'not_built',
    },
  })
  const cookie = reply.headers.get('set-cookie')!
  assert.match(cookie, /^__Host-admin_session=[A-Za-z0-9_-]{43};/)
  for (const part of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict']) assert.ok(cookie.includes(part), part)
  assert.ok(!/Domain=/i.test(cookie))
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  assert.equal((await c.get('/session')).status, 200)
  const stored = await h.dump()
  assert.ok(!stored.includes(c.cookie.split('=')[1]!))
  assert.ok(!stored.includes(body.challengeId))
  assert.ok(!stored.includes(PASSWORD))
})

test('unknown, disabled, invited and wrong password get the same answer', async () => {
  const h = await setup()
  await h.addStaff('off', 'viewer', { active: false })
  await h.addStaff('new', 'viewer', { invited: true })
  for (const [id, password] of [['nobody', PASSWORD], ['off', PASSWORD], ['new', PASSWORD], ['owner', 'wrong password here']] as const) {
    const reply = await h.login(id, password)
    assert.equal(reply.status, 401, id)
    assert.deepEqual(reply.body, { error: 'bad_credentials' }, id)
  }
})

test('a used code is never accepted again, nor is an older one', async () => {
  const h = await setup()
  const first = await h.signIn('owner')
  const used = await h.code('owner')
  const earlier = await h.code('owner', h.clock.now - 30_000)
  for (const code of [used, earlier]) {
    const c = h.client()
    const { body } = await h.login('owner', PASSWORD, c)
    const reply = await c.post('/auth/verify', { challengeId: body.challengeId, code })
    assert.deepEqual([reply.status, reply.body.error, c.cookie], [401, 'bad_code', ''])
  }
  await h.signIn('owner')
  assert.equal((await first.get('/session')).status, 200)
})

test('one code sent twice at once opens exactly one session', async () => {
  const h = await setup()
  const sameChallenge = async () => {
    const { body } = await h.login()
    const input = { challengeId: body.challengeId, code: await h.code('owner') }
    return Promise.all([h.client().post('/auth/verify', input), h.client().post('/auth/verify', input)])
  }
  const twoChallenges = async () => {
    const [a, b] = [await h.login(), await h.login()]
    const code = await h.code('owner')
    return Promise.all([a, b].map((l) => h.client().post('/auth/verify', { challengeId: l.body.challengeId, code })))
  }
  for (const attempt of [sameChallenge, twoChallenges]) {
    h.clock.now += MINUTE
    const replies = await attempt()
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 401])
  }
})

test('a challenge expires after five minutes and works once', async () => {
  const h = await setup()
  const late = await h.login()
  h.clock.now += 5 * MINUTE
  let reply = await h.client().post('/auth/verify', { challengeId: late.body.challengeId, code: await h.code('owner') })
  assert.deepEqual([reply.status, reply.body.error], [401, 'expired'])

  const once = await h.login()
  assert.equal((await h.client().post('/auth/verify', { challengeId: once.body.challengeId, code: await h.code('owner') })).status, 200)
  h.clock.now += MINUTE
  reply = await h.client().post('/auth/verify', { challengeId: once.body.challengeId, code: await h.code('owner') })
  assert.deepEqual([reply.status, reply.body.error], [401, 'expired'])
})

/** The console adds this to the first request after the person touched it. */
const BY_HAND = { 'x-admin-activity': 'user' }

test('a session ends after eight hours however busy it is', async () => {
  const h = await setup()
  const c = await h.signIn('owner')
  for (let minutes = 20; minutes < 8 * 60; minutes += 20) {
    h.clock.now += 20 * MINUTE
    assert.equal((await c.post('/list/staff', {}, BY_HAND)).status, 200, `${minutes} min`)
  }
  h.clock.now = c.session.expiresAt - 1
  assert.equal((await c.get('/session', BY_HAND)).status, 200)
  h.clock.now += 1
  assert.equal((await c.get('/session', BY_HAND)).status, 401)
  assert.equal((await c.post('/list/staff', {}, BY_HAND)).status, 401)
})

test('thirty idle minutes end a session, whatever the console asks for on its own', async () => {
  const h = await setup()
  const c = await h.signIn('owner')
  const start = h.clock.now
  for (const minutes of [10, 20, 29]) {
    h.clock.now = start + minutes * MINUTE
    assert.equal((await c.get('/session')).status, 200)
    assert.equal((await c.get('/snapshot')).status, 200)
    assert.equal((await c.post('/list/staff')).status, 200)
    for (const path of ['/alerts', '/system']) assert.equal((await c.get(path)).status, 404, path)
    // Only the console's own marker counts, and only with the value it sends.
    assert.equal((await c.get('/roles', { 'x-admin-activity': 'poll' })).status, 200)
  }
  h.clock.now = start + 30 * MINUTE
  assert.equal((await c.get('/session')).status, 401)
  assert.equal((await c.post('/list/staff', {}, BY_HAND)).status, 401)
})

test('what the person does keeps the session, whichever request reports it', async () => {
  const h = await setup()
  const c = await h.signIn('owner')
  // Including the ones the console also polls: someone who only reads request screens stays signed in.
  for (const [method, path] of [['get', '/session'], ['get', '/snapshot'], ['post', '/list/requests'], ['get', '/requests/R-1']] as const) {
    h.clock.now += 29 * MINUTE
    await c[method](path, ...(method === 'post' ? [{}, BY_HAND] : [BY_HAND]) as [never])
  }
  h.clock.now += 29 * MINUTE
  assert.equal((await c.get('/session')).status, 200)
  h.clock.now += MINUTE
  assert.equal((await c.get('/session')).status, 401)
})

test('logout revokes the session on the server, not only in the browser', async () => {
  const h = await setup()
  const c = await h.signIn('owner')
  const copied = c.cookie
  const reply = await c.post('/auth/logout')
  assert.equal(reply.status, 204)
  assert.match(reply.headers.get('set-cookie')!, /^__Host-admin_session=;.*Max-Age=0/)
  c.cookie = copied
  assert.equal((await c.get('/session')).status, 401)
  assert.equal((await h.client().post('/auth/logout')).status, 204)
})

test('disabling the account ends its sessions and pending sign-ins at once', async () => {
  const h = await setup()
  const c = await h.signIn('viewer')
  const pending = await h.login('viewer')
  const record = (await h.store.transaction((tx) => tx.get('staff', 'viewer')))!
  await h.store.transaction((tx) => tx.put('staff', 'viewer', { ...record, active: false }))
  assert.equal((await c.get('/session')).status, 401)
  h.clock.now += MINUTE
  const reply = await h.client().post('/auth/verify', { challengeId: pending.body.challengeId, code: await h.code('viewer') })
  assert.deepEqual([reply.status, reply.body.error], [401, 'expired'])
})

test('five failures lock the account for fifteen minutes, known or not', async () => {
  const h = await setup()
  for (const [id, ip] of [['owner', '192.0.2.10'], ['nobody', '192.0.2.11']] as const) {
    const c = h.client(ip)
    const statuses = []
    for (let i = 0; i < 5; i++) statuses.push((await h.login(id, 'wrong password here', c)).status)
    assert.deepEqual(statuses, [401, 401, 401, 401, 429], id)
    assert.deepEqual((await h.login(id, PASSWORD, c)).body, { error: 'locked' }, id)
    assert.equal((await h.login(id, PASSWORD, h.client('192.0.2.99'))).status, 429, `${id} from another address`)
  }
  h.clock.now += 15 * MINUTE
  assert.equal((await h.login()).status, 200)
})

test('wrong codes share the counter, and a correct password alone does not clear it', async () => {
  const h = await setup()
  const challenge = (await h.login()).body.challengeId
  for (let i = 0; i < 4; i++) {
    const reply = await h.client().post('/auth/verify', { challengeId: challenge, code: '000000' })
    assert.deepEqual([reply.status, reply.body.error], [401, 'bad_code'])
  }
  const again = (await h.login()).body.challengeId
  assert.equal((await h.client().post('/auth/verify', { challengeId: again, code: '000000' })).status, 429)
  assert.equal((await h.client().post('/auth/verify', { challengeId: challenge, code: await h.code('owner') })).status, 429)
  assert.equal((await h.login()).status, 429)
})

test('a completed sign-in clears the counter', async () => {
  const h = await setup()
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 4; i++) assert.equal((await h.login('owner', 'wrong password here')).status, 401)
    await h.signIn('owner')
  }
})

test('parallel guesses get no more than five password checks', async () => {
  let checks = 0
  const base = await harness()
  const h = await harness({ verifier: { ...base.verifier, verifyPassword: (p, s) => (checks++, base.verifier.verifyPassword(p, s)) } })
  await h.addStaff('owner', 'owner')
  const replies = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    h.client().post('/auth/login', { email: h.emailOf('owner'), password: `guess number ${i}` })))
  assert.equal(checks, 5)
  assert.equal(replies.filter((r) => r.status === 429).length >= 15, true)
})

test('one address cannot spray many accounts', async () => {
  const h = await setup()
  const spray = h.client('203.0.113.5')
  let blockedAt = 0
  for (let i = 1; i <= 40 && !blockedAt; i++)
    if ((await h.login(`guess${i}`, PASSWORD, spray)).status === 429) blockedAt = i
  assert.equal(blockedAt, 31)
  assert.equal((await h.login('owner', PASSWORD, spray)).status, 429)
  assert.equal((await h.login()).status, 200)
})

test('sign-ins are logged without passwords or codes', async () => {
  const h = await setup()
  await h.login('owner', 'wrong password here')
  await h.login('nobody', 'wrong password here')
  const c = h.client()
  const { body } = await h.login('owner', PASSWORD, c)
  await c.post('/auth/verify', { challengeId: body.challengeId, code: '000000' })
  await h.signIn('owner', c)
  const rows = (await c.post('/list/logins', { sort: 'at', dir: 'asc' })).body.rows
  assert.deepEqual(rows.map((r: any) => [r.staffId, r.result]), [['owner', 'failed'], ['owner', 'mfa_failed'], ['owner', 'ok']])
  assert.deepEqual(Object.keys(rows[0]).sort(), ['at', 'id', 'ip', 'result', 'staffId'])
})

test('requests from another site or without the console header are refused', async () => {
  const h = await setup()
  const c = await h.signIn('owner')
  const input = { email: h.emailOf('owner'), password: PASSWORD }
  const refused = [
    await h.client().post('/auth/login', input, { origin: 'https://evil.example.test' }),
    await h.client().post('/auth/login', input, { origin: undefined }),
    await h.client().post('/auth/login', input, { 'x-admin-request': undefined }),
    await c.get('/session', { 'x-admin-request': undefined }),
    await c.get('/session', { origin: 'https://evil.example.test' }),
    await c.post('/auth/logout', {}, { origin: 'null' }),
  ]
  for (const reply of refused) assert.deepEqual([reply.status, reply.body.error], [403, 'forbidden'])
  assert.equal((await c.get('/session')).status, 200)
})

test('malformed input is rejected and unexpected failures reveal nothing', async () => {
  const h = await setup()
  const c = h.client()
  for (const body of ['{', '[]', '"x"', 'null', JSON.stringify({ email: 'x'.repeat(20_000) })]) {
    const reply = await c.post('/auth/login', body)
    assert.deepEqual([reply.status, reply.body.error], [400, 'invalid'], body.slice(0, 20))
  }
  assert.equal((await c.post('/auth/login', {}, { 'content-type': 'text/plain' })).status, 400)
  assert.equal((await c.post('/auth/login', { email: h.emailOf('owner'), password: 'x'.repeat(2000) })).status, 401)

  const broken = await harness({ store: { transaction: async () => { throw new Error('db password is hunter2') } } })
  const reply = await broken.client().post('/auth/login', { email: 'a@example.test', password: PASSWORD })
  assert.equal(reply.status, 500)
  assert.deepEqual(reply.body, { error: 'server' })
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  assert.equal(broken.errors.length, 1)
})

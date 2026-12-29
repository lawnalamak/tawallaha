/** Public partner routes, real SQLite-backed Durable Object, no access to external services. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare, Response as RuntimeResponse } from 'miniflare'
import { IDENTITY_HEADER, identityKey, PartnerError, workspace } from '../../shared/contracts/partner'
import { phoneStandIn } from './phone-standin.testing'
import { keep } from './testing'
import { dispatchSnapshot } from '../../shared/contracts/partner/dispatch'

const ORIGIN = 'https://tawallaha.com'
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'
const OFF = { type: 'availability', available: false }
let runtime: Miniflare
let dir: string
let script: string
let cookies: Record<string, string>
const phone = phoneStandIn(Date.now, { codes: true })
const start = (withCodes = false) =>
  new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2025-12-01',
    durableObjects: { PARTNER_PORTAL: { className: 'DispatchFixture', useSQLite: true } },
    durableObjectsPersist: dir,
    bindings: { PARTNER_SECRET: 'test-only'.repeat(5), PARTNER_OTP: withCodes ? 'on' : 'off' },
    ratelimits: { AUTH_LIMIT: { simple: { limit: 100, period: 60 } } },
    serviceBindings: {
      async PARTNER_PHONE(req: { url: string; text(): Promise<string> }) {
        const body = JSON.parse(await req.text())
        try {
          switch (req.url) {
            case 'https://wa.internal/v1/partner/phone/code/send':
              return RuntimeResponse.json(await phone.code!.send(body))
            case 'https://wa.internal/v1/partner/phone/code/verify':
              return RuntimeResponse.json(await phone.code!.verify(body))
            default:
              throw Error('unexpected phone operation')
          }
        } catch (error) {
          if (!(error instanceof PartnerError)) throw error
          return RuntimeResponse.json({ error: error.message }, { status: 422 })
        }
      },
    },
    outboundService() {
      throw Error('unexpected external call')
    },
  })

async function fixture(op: string, id?: string, state?: string) {
  const ns = (await runtime.getDurableObjectNamespace('PARTNER_PORTAL')) as unknown as {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> }
  }
  const res = await ns.get(ns.idFromName('portal-v1')).fetch('https://fixture.test/', {
    method: 'POST',
    body: JSON.stringify({ op, id, state }),
  })
  return res.json() as Promise<Record<string, string>>
}

before(async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./dispatch-worker.testing.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
  script = bundle.outputFiles[0].text
  dir = await mkdtemp(join(tmpdir(), 'partner-dispatch-'))
  runtime = start()
  cookies = await fixture('init')
})
after(async () => {
  await runtime?.dispose()
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function exchange(body: object) {
  const res = await runtime.dispatchFetch('https://tawallaha.internal/opportunities', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as { count?: number; results?: { price: number }[] }
}
const account = async (id: string) => {
  const jar = { cookie: cookies[id] ?? '', flow: '' }
  let identity = ''
  const call = async (path: string, body?: object, key?: string, who = identity) => {
    // This test supplies the exact Cookie header. Avoid Undici's attempt to replay
    // Miniflare's one-shot POST stream during interactive authentication on 401.
    const res = await runtime.dispatchFetch(ORIGIN + '/partner/v1' + path, {
      credentials: 'omit',
      method: body ? 'POST' : 'GET',
      headers: {
        Origin: ORIGIN,
        Cookie: [jar.cookie, jar.flow].filter(Boolean).join('; '),
        'CF-Connecting-IP': '203.0.113.68',
        'Content-Type': 'application/json',
        ...(who && { [IDENTITY_HEADER]: who }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const set = res.headers.get('Set-Cookie')
    if (set) keep(jar, set)
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : undefined }
  }
  const whoAmI = async () => {
    const session = (await call('/session', undefined, undefined, '')).body
    identity = identityKey(session) ?? ''
    return session
  }
  await whoAmI()
  const snapshot = async () => dispatchSnapshot.parse((await call('/dispatch')).body)
  const act = (body: object, key?: string) => call('/dispatch/actions', body, key)
  return { call, identity, snapshot, act, whoAmI }
}

async function invite() {
  const owner = await account('biz_a_e1')
  const old = (await owner.snapshot()).items
  const batch = crypto.randomUUID()
  const result = await exchange({
    op: 'invite',
    batch,
    city: 'الرياض',
    service: 'صيانة منزلية',
    need: 'فحص وتقدير تكلفة الإصلاح',
  })
  assert.equal(result.count, 1)
  const item = (await owner.snapshot()).items.find((i) => !old.some((o) => o.requestId === i.requestId))!
  assert.equal(item.revision, 0)
  const claim = { type: 'claim', requestId: item.requestId, expectedRevision: 0 }
  const assign = (employeeId: string, branchId: string | null) => ({
    ...claim,
    type: 'assign',
    employeeId,
    branchId,
  })
  const remove = () => exchange({ op: 'remove', batches: [batch] })
  return { owner, claim, assign, remove, batch, id: item.requestId }
}

test('dispatch requires an active account and a matching screen, without exposing phone numbers', async () => {
  const anonymous = await account('anonymous')
  assert.equal((await anonymous.call('/dispatch')).status, 401)
  const owner = await account('biz_a_e1')
  const viewer = await account('biz_b_e2')
  assert.equal((await owner.call('/dispatch', undefined, undefined, viewer.identity)).status, 409)
  assert.equal((await owner.call('/dispatch/actions', OFF, 'off', '')).status, 400)
  assert.equal((await owner.act(OFF)).status, 400)
  assert.equal((await owner.act({ ...OFF, employeeId: 'agent' }, 'forge')).status, 422)
  assert.equal((await viewer.act(OFF, 'off')).status, 403)
  const snapshot = await owner.snapshot()
  assert.ok(snapshot.capabilities.includes('assign'))
  assert.ok(!snapshot.capabilities.includes('execution'))
  assert.ok(!snapshot.capabilities.includes('team'))
  assert.deepEqual(snapshot.items, [])
  assert.ok(snapshot.roster.every((p) => !('phone' in p)))
  const manager = await account('biz_a_e2')
  const staffRoster = (await manager.snapshot()).roster
  const ownerSeat = snapshot.roster.find((e) => e.role === 'owner')!
  const workLabel = staffRoster.find((e) => e.id === ownerSeat.id)!
  assert.equal(workLabel.name, (await owner.call('/workspace')).body.business.name)
  assert.notEqual(workLabel.name, ownerSeat.name)
  assert.ok(!staffRoster.some((e) => e.branchIds.includes('br_a2')))
})

test('two claims have one winner; replay is scoped to a member and survives restart', async () => {
  const { owner, claim, remove } = await invite()
  const manager = await account('biz_a_e2')
  const other = await account('biz_b_e1')
  assert.equal((await other.act(claim, 'same')).status, 404)
  assert.equal((await other.call('/requests/' + claim.requestId)).status, 404)
  const answers = await Promise.all([owner.act(claim, 'same'), manager.act(claim, 'same')])
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409])
  const winner = answers[0].status === 200 ? owner : manager
  assert.equal((await winner.act(OFF, 'same')).status, 409)
  assert.equal((await winner.act(OFF, 'off')).status, 200)
  assert.equal((await other.snapshot()).available, true)
  await runtime.dispose()
  runtime = start()
  const replay = dispatchSnapshot.parse((await winner.act(claim, 'same')).body)
  assert.equal(replay.available, false)
  assert.equal(replay.items[0].revision, 1)
  assert.equal(
    (await winner.act({ ...claim, type: 'release', expectedRevision: 1 }, 'release')).status,
    200,
  )
  assert.equal((await winner.act(claim, 'same')).body.items[0].employeeId, null)
  assert.equal((await winner.act(claim, 'new-key')).status, 409)
  await remove()
  assert.deepEqual((await owner.snapshot()).items, [])
})

test('a lost claim refreshes only the authorized prior revision without naming the winner', async () => {
  const { owner, claim, assign, id, remove } = await invite()
  const agent = await account('agent')
  const restricted = await account('agent_a1')
  const tech = await account('biz_a_e3')
  const other = await account('biz_b_e1')
  const hidden = { status: 404, body: { error: 'not_found' } }
  const stale = { status: 409, body: { error: 'claim_lost' } }
  assert.equal((await agent.snapshot()).items[0].requestId, id)
  assert.equal((await restricted.snapshot()).items[0].requestId, id)
  assert.equal((await owner.act(claim, 'winner')).status, 200)
  assert.deepEqual(await agent.act(claim, 'lost'), stale)
  assert.deepEqual(await restricted.act(claim, 'lost'), stale)
  assert.deepEqual(await other.act(claim, 'foreign'), hidden)
  assert.deepEqual(await tech.act(claim, 'tech'), hidden)
  assert.deepEqual(await agent.act({ ...claim, type: 'release' }, 'release'), hidden)
  assert.deepEqual(await agent.act({ ...claim, expectedRevision: 1 }, 'guess'), hidden)
  assert.deepEqual((await agent.snapshot()).items, [])
  assert.equal((await agent.call(LIST)).body.total, 0)
  assert.deepEqual(await agent.call('/requests/' + id), hidden)
  const reassign = { ...assign('biz_a_e3', 'br_a2'), expectedRevision: 1 }
  assert.equal((await owner.act(reassign, 'switch')).status, 200)
  assert.deepEqual(await agent.act({ ...claim, expectedRevision: 1 }, 'never-free'), hidden)
  const release = { ...claim, type: 'release', expectedRevision: 2 }
  const released = await tech.act(release, 'tech-release')
  assert.equal(released.status, 200)
  assert.deepEqual(released.body.items, [])
  assert.deepEqual(await tech.call('/requests/' + id), hidden)
  assert.equal((await tech.call(LIST)).body.total, 0)
  const free = { ...claim, expectedRevision: 3 }
  assert.equal((await owner.act(free, 'win-again')).status, 200)
  assert.deepEqual(await restricted.act(free, 'wrong-branch'), hidden)
  assert.deepEqual(await agent.act(free, 'again'), stale)
  await fixture('state', id, 'cancelled')
  assert.deepEqual(await agent.act(free, 'closed'), hidden)
  await remove()
})

test('branch and employee restrictions cover assignments, lists, dashboard, detail, and commands', async () => {
  const { owner, assign, id, remove } = await invite()
  const tech = await account('biz_a_e3')
  const manager = await account('biz_a_e2')
  const agent = await account('agent')
  const assignTech = assign('biz_a_e3', 'br_a2')
  assert.equal((await agent.act(assignTech, 'assign')).status, 403)
  assert.equal((await tech.call('/requests/' + id)).status, 404)
  assert.equal((await owner.act(assign('biz_b_e1', null), 'other')).status, 422)
  assert.equal((await owner.act(assign('biz_a_e3', 'br_a1'), 'wrong')).status, 422)
  assert.equal((await manager.act(assignTech, 'outside')).status, 422)
  assert.equal((await manager.act(assign('biz_a_e2', 'br_a1'), 'own')).status, 200)
  const widen = { ...assign('biz_a_e1', null), expectedRevision: 1 }
  assert.equal((await manager.act(widen, 'drop-branch')).status, 422)
  assignTech.expectedRevision = 1
  assert.equal((await owner.act(assignTech, 'assign')).status, 200)
  assert.equal((await tech.snapshot()).roster.length, 1)
  assert.equal((await tech.call('/requests/' + id)).body.branchId, 'br_a2')
  for (const hidden of [manager, agent]) {
    assert.deepEqual((await hidden.snapshot()).items, [])
    assert.equal((await hidden.call(LIST)).body.total, 0)
    assert.deepEqual((await hidden.call('/dashboard')).body.urgent, [])
    assert.equal((await hidden.call('/requests/' + id)).status, 404)
    assert.equal(
      (await hidden.call('/requests/' + id + '/commands', { type: 'view' }, 'see')).status,
      404,
    )
  }
  await fixture('state', id, 'scheduled')
  const trip = (type: string, expectedRevision: number) =>
    tech.act({ type, expectedRevision, requestId: id }, type)
  assert.equal((await trip('arrived', 2)).status, 409)
  assert.equal((await trip('en_route', 2)).body.items[0].progress, 'en_route')
  assert.equal((await trip('arrived', 3)).body.items[0].progress, 'arrived')
  await fixture('state', id, 'in_progress')
  assert.equal((await trip('release', 4)).status, 409)
  await fixture('state', id, 'cancelled')
  assert.deepEqual((await tech.snapshot()).items, [])
  await remove()
})

test('assignments survive a real offer; the customer receives no employee data', async () => {
  const { owner, claim, assign, id, remove, batch } = await invite()
  const agent = await account('agent')
  const outcome = await agent.act(claim, 'offer')
  assert.equal(outcome.status, 200)
  const command = {
    type: 'send_offer',
    offer: {
      form: 'quick',
      kind: 'total',
      price: 200,
      currency: 'SAR',
      extras: [],
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      durationMinutes: 120,
      terms: '',
      warranty: '',
      validUntil: new Date(Date.now() + 43_200_000).toISOString(),
      note: '',
      attachments: [],
    },
  }
  const path = '/requests/' + id + '/commands'
  assert.equal((await agent.call(path, command, 'offer')).status, 200)
  assert.equal((await agent.call(path, command, 'offer')).status, 200)
  const [item] = (await owner.snapshot()).items
  assert.deepEqual([item.employeeId, item.state, item.revision], ['agent', 'offered', 1])
  const read = await exchange({ op: 'read', batches: [batch] })
  assert.deepEqual(
    read.results?.map((r) => r.price),
    [200],
  )
  assert.doesNotMatch(JSON.stringify(read), /employeeId|assignment|agent|branchId|offDuty/)
  assert.equal(
    (await owner.act({ ...assign('biz_a_e1', null), expectedRevision: 1 }, 'retake')).status,
    200,
  )
  assert.equal((await agent.call(path, command, 'offer')).status, 404)
  assert.deepEqual((await agent.act(claim, 'offer')).body.items, [])
  await remove()
})

test('a disabled employee immediately loses access and releases their assignment', async () => {
  const { owner, claim, remove } = await invite()
  const agent = await account('agent')
  assert.equal((await agent.act(claim, 'take')).status, 200)
  await fixture('disable', 'agent')
  assert.equal((await agent.call('/dispatch')).status, 401)
  const { revision, employeeId, progress } = (await owner.snapshot()).items[0]
  assert.deepEqual([revision, employeeId, progress], [2, null, 'unassigned'])
  assert.equal((await owner.act({ ...claim, expectedRevision: 1 }, 'stale')).status, 409)
  await remove()
})

test('a phone-verified invite grants just one seat; disabling it ends both sessions and frees the claim', async () => {
  await runtime.dispose()
  runtime = start(true)
  const { owner, claim, assign, id, remove } = await invite()
  assert.ok((await owner.snapshot()).capabilities.includes('team'))
  const employee = {
    id: 'browser-id',
    name: 'موظف الاختبار',
    role: 'agent',
    phone: '966500000089',
    branchIds: ['br_a1'],
    state: 'invited',
  }
  const action = '/workspace/actions'
  const created = await owner.call(action, { type: 'save_employee', employee }, 'new-seat')
  assert.equal(created.status, 200)
  const seat = workspace.parse(created.body).employees.find((e) => e.phone === employee.phone)!
  assert.notEqual(seat.id, employee.id)
  assert.equal(seat.state, 'invited')
  assert.equal((await owner.act(assign(seat.id, 'br_a1'), 'premature')).status, 422)

  const staff = await account('new-browser')
  const challenge = async (tab: typeof staff) => {
    const sent = await tab.call('/phone/code', { phone: employee.phone, consent: true })
    assert.equal(sent.status, 200)
    const message = phone.sent.at(-1)!
    assert.equal(message.to, employee.phone)
    return { challengeId: sent.body.challengeId, code: message.code }
  }
  const verify = '/phone/code/verify'
  const otp = await challenge(staff)
  const wrong = otp.code === '000000' ? '111111' : '000000'
  assert.equal((await staff.call(verify, { ...otp, code: wrong })).status, 422)
  assert.equal((await staff.call('/team/join')).status, 401)
  assert.equal((await staff.call(verify, otp)).body.error, 'no_partner')
  assert.equal((await staff.call('/dispatch')).status, 401)
  const invites = (await staff.call('/team/join')).body
  assert.equal(invites.length, 1)
  const answer = { inviteId: invites[0].inviteId, accept: true }
  const second = await account('other-browser')
  assert.equal((await second.call('/team/join', answer, 'unproven')).status, 401)
  assert.equal((await staff.call('/team/join', answer, 'accept')).status, 204)
  const session = await staff.whoAmI()
  assert.deepEqual([session.businessId, session.employeeId, session.role], ['biz_a', seat.id, 'agent'])
  const scope = await staff.snapshot()
  assert.ok(scope.capabilities.includes('claim'))
  assert.ok(!scope.capabilities.includes('team') && !scope.capabilities.includes('assign'))
  assert.equal((await staff.call(action, { type: 'remove_employee', id: seat.id }, 'drop')).status, 403)
  assert.equal((await staff.act(assign(seat.id, 'br_a1'), 'assign')).status, 403)
  assert.equal((await staff.act(claim, 'take')).status, 200)
  assert.equal((await staff.call('/requests/' + id)).status, 200)
  assert.equal((await owner.snapshot()).items[0].employeeId, seat.id)
  const outsider = await account('biz_b_e1')
  assert.equal((await outsider.call('/requests/' + id)).status, 404)
  assert.equal((await outsider.act(claim, 'take')).status, 404)
  assert.equal((await second.call(verify, await challenge(second))).status, 200)
  assert.equal((await second.whoAmI()).employeeId, seat.id)
  assert.equal((await second.snapshot()).items[0].employeeId, seat.id)

  const disabled = await owner.call(
    action,
    {
      type: 'save_employee',
      employee: { ...seat, state: 'disabled' },
    },
    'disable-seat',
  )
  assert.equal(disabled.status, 200)
  assert.equal((await staff.act(claim, 'take')).status, 401)
  assert.equal((await second.call('/requests/' + id)).status, 401)
  assert.equal(await staff.whoAmI(), null)
  assert.equal(await second.whoAmI(), null)
  const [item] = (await owner.snapshot()).items
  assert.deepEqual([item.employeeId, item.progress, item.revision], [null, 'unassigned', 2])
  assert.equal((await owner.act({ ...claim, expectedRevision: item.revision }, 'reclaim')).status, 200)
  assert.equal((await second.call(verify, await challenge(second))).body.error, 'no_partner')
  assert.equal((await second.call('/dispatch')).status, 401)
  await remove()
})

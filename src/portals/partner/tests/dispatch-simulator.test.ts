import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Employee } from '../../../../shared/contracts/partner'
import { fails, HOUR, offer, world } from './helpers'

const OWNER_A = ['biz_a'] as const

/** Business A with its owner signed in, plus an agent and a second technician who accepted. */
async function team() {
  const w = world()
  const { sim } = w
  await sim.signIn(...OWNER_A)
  const add = async (name: string, role: Employee['role'], phone: string, branchIds: string[] = []) => {
    await sim.act(
      { type: 'save_employee', employee: { id: `emp_${role}_x`, name, role, phone, branchIds, state: 'invited' } },
      `add-${phone}`,
    )
    sim.provePhone(phone)
    const [invite] = (await sim.dispatch.invites())!
    await sim.dispatch.answerInvite(invite.inviteId, true, `join-${phone}`)
    await sim.signIn(...OWNER_A)
    return invite.inviteId
  }
  const agent = await add('هند (تجريبي)', 'agent', '966500009001')
  const owner = (await sim.session())!.employeeId
  const roster = (await sim.dispatch.snapshot())!.roster
  const technician = roster.find((e) => e.role === 'technician')!.id
  const manager = roster.find((e) => e.role === 'manager')!.id
  const as = (employeeId: string) => sim.signIn('biz_a', employeeId)
  const item = async (requestId: string) =>
    (await sim.dispatch.snapshot())!.items.find((i) => i.requestId === requestId)
  const inState = async (state: string) =>
    (await sim.list({ bucket: 'all', search: '', sort: 'deadline', city: '', branchId: '', limit: 100, offset: 0 })).items.find(
      (r) => r.state === state,
    )!
  return { ...w, owner, agent, technician, manager, as, item, inState }
}

test('the first employee to claim holds the task, and the second is told so', async () => {
  const { sim, agent, manager, as, item, inState } = await team()
  const request = await inState('new')
  await as(agent)
  const before = (await item(request.id))!
  assert.equal(before.progress, 'unassigned')
  const claim = { type: 'claim', requestId: request.id, expectedRevision: before.revision } as const
  await sim.dispatch.act(claim, 'c1')
  assert.equal((await item(request.id))!.employeeId, agent)

  await as(manager)
  await fails(() => sim.dispatch.act(claim, 'c2'), 'conflict')
  assert.equal((await item(request.id))!.employeeId, agent)
})

test('repeating one attempt has one effect', async () => {
  const { sim, agent, as, item, inState } = await team()
  const request = await inState('new')
  await as(agent)
  const revision = (await item(request.id))!.revision
  const claim = { type: 'claim', requestId: request.id, expectedRevision: revision } as const
  await sim.dispatch.act(claim, 'same')
  await sim.dispatch.act(claim, 'same')
  assert.equal((await item(request.id))!.revision, revision + 1)
  await fails(() => sim.dispatch.act({ type: 'availability', available: false }, 'same'), 'conflict')
})

test('only the owner or a manager assigns, and only to someone who can do it', async () => {
  const { sim, agent, technician, as, item, inState } = await team()
  const request = await inState('scheduled')
  const revision = (await item(request.id))!.revision
  const assign = (employeeId: string, branchId: string | null) =>
    ({ type: 'assign', requestId: request.id, expectedRevision: revision, employeeId, branchId }) as const

  await as(agent)
  await fails(() => sim.dispatch.act(assign(technician, 'br_a2'), 'a1'), 'forbidden')
  await as(technician)
  await fails(() => sim.dispatch.act(assign(technician, 'br_a2'), 'a2'), 'not_found')
  await sim.signIn(...OWNER_A)
  // The technician covers the second branch only.
  await fails(() => sim.dispatch.act(assign(technician, 'br_a1'), 'a3'), 'invalid')
  await fails(() => sim.dispatch.act(assign('nobody', 'br_a2'), 'a4'), 'invalid')
  await sim.dispatch.act(assign(technician, 'br_a2'), 'a5')
  assert.equal((await item(request.id))!.progress, 'assigned')
  assert.equal((await sim.get(request.id)).branchId, 'br_a2')
})

test('a technician sees and works only what was assigned to them', async () => {
  const { sim, technician, as, item, inState } = await team()
  const request = await inState('scheduled')
  await as(technician)
  assert.deepEqual((await sim.dispatch.snapshot())!.items, [])
  assert.deepEqual(
    (await sim.dispatch.snapshot())!.roster.map((e) => e.id),
    [technician],
  )

  await sim.signIn(...OWNER_A)
  await sim.dispatch.act(
    { type: 'assign', requestId: request.id, expectedRevision: (await item(request.id))!.revision, employeeId: technician, branchId: 'br_a2' },
    'a',
  )
  await as(technician)
  const mine = (await sim.dispatch.snapshot())!.items
  assert.deepEqual(mine.map((i) => i.requestId), [request.id])

  const step = async (type: 'en_route' | 'arrived', key: string) =>
    sim.dispatch.act({ type, requestId: request.id, expectedRevision: (await item(request.id))!.revision }, key)
  await fails(() => step('arrived', 'too-early-is-fine'), 'conflict')
  await step('en_route', 'e')
  assert.equal((await item(request.id))!.progress, 'en_route')
  await step('arrived', 'r')
  await sim.command(request.id, { type: 'start' }, 'start')
  assert.equal((await item(request.id))!.progress, 'working')
  await sim.command(request.id, { type: 'report_done', summary: '' }, 'done')
  assert.equal((await item(request.id))!.progress, 'reported')
})

test('a command on a task held by someone else is refused for a technician', async () => {
  const { sim, owner, technician, as, item, inState } = await team()
  const request = await inState('scheduled')
  await sim.dispatch.act(
    { type: 'assign', requestId: request.id, expectedRevision: (await item(request.id))!.revision, employeeId: owner, branchId: null },
    'a',
  )
  await as(technician)
  await fails(() => sim.command(request.id, { type: 'start' }, 's'), 'forbidden')
})

test('a cancellation after assignment closes the task for its holder', async () => {
  const { sim, technician, as, item, inState } = await team()
  const request = await inState('scheduled')
  await sim.dispatch.act(
    { type: 'assign', requestId: request.id, expectedRevision: (await item(request.id))!.revision, employeeId: technician, branchId: 'br_a2' },
    'a',
  )
  sim.simulate('cancel', request.id)
  await as(technician)
  assert.deepEqual((await sim.dispatch.snapshot())!.items, [])
})

test('releasing gives the task back; a task under way cannot be released', async () => {
  const { sim, agent, as, item, inState } = await team()
  const request = await inState('new')
  await as(agent)
  const revision = async () => (await item(request.id))!.revision
  await sim.dispatch.act({ type: 'claim', requestId: request.id, expectedRevision: await revision() }, 'c')
  await sim.dispatch.act({ type: 'release', requestId: request.id, expectedRevision: await revision() }, 'r')
  assert.equal((await item(request.id))!.employeeId, null)

  await sim.signIn(...OWNER_A)
  const working = await inState('in_progress')
  await fails(
    async () =>
      sim.dispatch.act({ type: 'release', requestId: working.id, expectedRevision: (await item(working.id))!.revision }, 'r2'),
    'conflict',
  )
})

test('availability is the employee’s own and leaves their task and the intake alone', async () => {
  const { sim, agent, as, item, inState } = await team()
  const request = await inState('new')
  await as(agent)
  await sim.dispatch.act({ type: 'claim', requestId: request.id, expectedRevision: (await item(request.id))!.revision }, 'c')
  const receiving = (await sim.workspace()).business.receiving
  await sim.dispatch.act({ type: 'availability', available: false }, 'off')
  const snapshot = (await sim.dispatch.snapshot())!
  assert.equal(snapshot.available, false)
  assert.equal((await item(request.id))!.employeeId, agent)
  assert.equal((await sim.workspace()).business.receiving, receiving)
})

test('a viewer reads and changes nothing', async () => {
  const { sim } = world()
  await sim.signIn('biz_b')
  const viewer = (await sim.dispatch.snapshot())!.roster.find((e) => e.role === 'viewer')!.id
  await sim.signIn('biz_b', viewer)
  const snapshot = (await sim.dispatch.snapshot())!
  assert.ok(snapshot.items.length)
  await fails(() => sim.dispatch.act({ type: 'availability', available: false }, 'v1'), 'forbidden')
  const first = snapshot.items.find((i) => i.progress === 'unassigned')!
  await fails(
    () => sim.dispatch.act({ type: 'claim', requestId: first.requestId, expectedRevision: first.revision }, 'v2'),
    'forbidden',
  )
})

test('another business’s task does not exist', async () => {
  const { sim, inState } = await team()
  const request = await inState('new')
  await sim.signIn('biz_b')
  await fails(() => sim.dispatch.act({ type: 'claim', requestId: request.id, expectedRevision: 0 }, 'x'), 'not_found')
})

test('an invitation is shown to the proven number only, and can be declined or expire', async () => {
  const { sim, clock } = world()
  await sim.signIn(...OWNER_A)
  await sim.act(
    {
      type: 'save_employee',
      employee: { id: 'emp_new', name: 'خالد (تجريبي)', role: 'agent', phone: '966500009002', branchIds: [], state: 'invited' },
    },
    'add',
  )
  await sim.signOut()
  await fails(() => sim.dispatch.invites(), 'unauthorized')
  sim.provePhone('966500009999')
  assert.deepEqual(await sim.dispatch.invites(), [])

  sim.provePhone('966500009002')
  const [invite] = (await sim.dispatch.invites())!
  assert.equal(invite.businessName, 'برودة الدار')
  assert.equal(invite.role, 'agent')
  clock.now += 2 * HOUR
  await fails(() => sim.dispatch.answerInvite(invite.inviteId, true, 'late'), 'unauthorized')

  sim.provePhone('966500009002')
  await sim.dispatch.answerInvite(invite.inviteId, false, 'no')
  assert.equal(await sim.session(), null)
  assert.deepEqual(await sim.dispatch.invites(), [])
})

test('accepting signs the invited person in with the role they were given', async () => {
  const { sim, agent, as } = await team()
  await as(agent)
  assert.equal((await sim.session())!.role, 'agent')
  assert.ok((await sim.dispatch.snapshot())!.capabilities.includes('claim'))
})

test('an offer can still be sent by the one who claimed', async () => {
  const { sim, clock, agent, as, item, inState } = await team()
  const request = await inState('new')
  await as(agent)
  await sim.dispatch.act({ type: 'claim', requestId: request.id, expectedRevision: (await item(request.id))!.revision }, 'c')
  await sim.command(request.id, { type: 'send_offer', offer: offer(clock.now) }, 'o')
  assert.equal((await sim.get(request.id)).state, 'offered')
})

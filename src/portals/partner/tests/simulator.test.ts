import test from 'node:test'
import assert from 'node:assert/strict'
import { partnerRequest, workspace, dashboard, PartnerError } from '../../../../shared/contracts/partner'
import { all, HOUR, offer, world } from './helpers'

const code = (expected: string, message?: string) => (e: unknown) =>
  e instanceof PartnerError && e.code === expected && (!message || e.message === message)

test('everything the simulator returns matches the shared contract', async () => {
  const { sim } = world()
  await sim.signIn('biz_a')
  const list = await sim.list(all)
  assert.ok(list.total >= 20)
  for (const item of list.items) partnerRequest.parse(item)
  workspace.parse(await sim.workspace())
  dashboard.parse(await sim.dashboard())
})

test('one partner can never read or change another partner’s requests', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const mine = (await sim.list(all)).items.map((r) => r.id)
  await sim.signIn('biz_b')
  const theirs = (await sim.list(all)).items.map((r) => r.id)
  assert.ok(theirs.length > 0)
  assert.equal(theirs.filter((id) => mine.includes(id)).length, 0)
  await assert.rejects(sim.get(mine[0]), code('not_found'))
  await assert.rejects(
    sim.command(mine[0], { type: 'send_offer', offer: offer(clock.now) }, 'k'),
    code('not_found'),
  )
  await assert.rejects(
    sim.act({ type: 'request_suggestion', requestId: mine[0] }, 'k2'),
    code('not_found'),
  )
  assert.equal(sim.simulate('cancel', mine[0]), null)
})

test('customer phone and address stay hidden until consent and selection', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  let r = await sim.get(id)
  assert.equal(r.contact, null)
  assert.equal(r.exactLocation, null)
  assert.ok(!/9665\d{7}|شارع تجريبي/.test(JSON.stringify(r)))
  r = await sim.command(id, { type: 'send_offer', offer: offer(clock.now) }, 'a')
  assert.equal(r.contact, null)
  sim.simulate('select_offer', id)
  r = await sim.get(id)
  assert.equal(r.exactLocation, null, 'no address before the visit is confirmed')
  // No offer or field about any other provider exists in what a partner receives.
  assert.equal(r.offers.length, 1)
})

test('full life cycle from a new opportunity to a confirmed close', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  await sim.command(id, { type: 'view' }, 'v')
  await sim.command(id, { type: 'send_offer', offer: offer(clock.now, 200) }, 'o1')
  sim.simulate('ask_discount', id)
  await assert.rejects(
    sim.command(id, { type: 'revise_offer', offer: offer(clock.now, 200) }, 'o2'),
    code('invalid', 'not_lower'),
  )
  await assert.rejects(
    sim.command(id, { type: 'revise_offer', offer: offer(clock.now, 150, { kind: 'visit' }) }, 'o3'),
    code('invalid', 'not_lower'),
  )
  let r = await sim.command(id, { type: 'revise_offer', offer: offer(clock.now, 180) }, 'o4')
  assert.equal(r.state, 'offered')
  assert.deepEqual(
    r.offers.map((o) => o.state),
    ['superseded', 'active'],
  )
  sim.simulate('select_offer', id)
  r = await sim.command(id, { type: 'confirm_appointment' }, 'c')
  assert.equal(r.state, 'scheduled')
  const later = new Date(clock.now + 48 * HOUR).toISOString()
  await sim.command(id, { type: 'propose_reschedule', startsAt: later, reason: 'ازدحام' }, 'p')
  await assert.rejects(sim.command(id, { type: 'start' }, 's0'), code('conflict', 'reschedule_pending'))
  sim.simulate('accept_reschedule', id)
  await sim.command(id, { type: 'start' }, 's')
  const file = { id: 'f', name: 'done.jpg', type: 'image/jpeg' as const, size: 10 }
  await sim.command(id, { type: 'add_proof', files: [file] }, 'f')
  await sim.command(id, { type: 'report_done', summary: 'تم' }, 'd')
  sim.simulate('complain', id)
  await sim.command(id, { type: 'reply_complaint', message: 'سأزورك غدًا' }, 'rc')
  sim.simulate('confirm_done', id)
  r = await sim.get(id)
  assert.equal(r.state, 'completed')
  assert.equal(r.appointment?.startsAt, later)
  assert.ok(r.rating)
})

test('repeating a write with the same key has one effect; reusing the key differently fails', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  const command = { type: 'send_offer', offer: offer(clock.now) } as const
  await sim.command(id, command, 'same')
  const again = await sim.command(id, command, 'same')
  assert.equal(again.offers.length, 1)
  await assert.rejects(
    sim.command(id, { type: 'withdraw_offer', reason: '' }, 'same'),
    code('conflict', 'key_reused'),
  )
  const service = {
    id: 'x',
    name: 'خدمة',
    unit: '',
    price: 5,
    minPrice: 5,
    currency: 'SAR',
    active: true,
  } as const
  await sim.act({ type: 'save_service', service }, 'svc')
  const ws = await sim.act({ type: 'save_service', service }, 'svc')
  assert.equal(ws.services.filter((s) => s.id === 'x').length, 1)
})

test('response deadline and offer validity expire on their own', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const silent = sim.simulate('new_request')!
  const offered = sim.simulate('new_request')!
  await sim.command(offered, { type: 'send_offer', offer: offer(clock.now) }, 'o')
  clock.now += 7 * HOUR
  await sim.signIn('biz_a')
  assert.equal((await sim.get(silent)).state, 'expired')
  assert.equal((await sim.get(offered)).state, 'offered', 'a valid offer outlives the response window')
  await assert.rejects(
    sim.command(silent, { type: 'send_offer', offer: offer(clock.now) }, 'late'),
    code('expired'),
  )
  clock.now += 7 * HOUR
  await sim.signIn('biz_a')
  const r = await sim.get(offered)
  assert.equal(r.state, 'expired')
  assert.equal(r.offers[0].state, 'expired')
})

test('offers in the past are refused', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  const past = new Date(clock.now - 1).toISOString()
  await assert.rejects(
    sim.command(id, { type: 'send_offer', offer: offer(clock.now, 10, { startsAt: past }) }, '1'),
    code('invalid', 'start_time'),
  )
  await assert.rejects(
    sim.command(id, { type: 'send_offer', offer: offer(clock.now, 10, { validUntil: past }) }, '2'),
    code('invalid', 'validity'),
  )
})

test('roles limit what an employee can do and see', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a', 'biz_a_e3') // technician, second branch only
  const list = (await sim.list(all)).items
  assert.ok(list.every((r) => !r.branchId || r.branchId === 'br_a2'))
  const ws = await sim.workspace()
  assert.ok(ws.employees.filter((e) => e.id !== 'biz_a_e3').every((e) => e.phone.startsWith('••••')))
  assert.ok(
    ws.services.every((s) => s.minPrice === 0),
    'lowest prices are private to managers',
  )
  const open = list.find((r) => r.state === 'new')!
  await assert.rejects(
    sim.command(open.id, { type: 'send_offer', offer: offer(clock.now) }, 'k'),
    code('forbidden'),
  )
  await assert.rejects(sim.act({ type: 'remove_employee', id: 'biz_a_e2' }, 'k2'), code('forbidden'))
  await sim.signIn('biz_b', 'biz_b_e2') // viewer
  await assert.rejects(
    sim.act({ type: 'set_receiving', receiving: false, reason: '' }, 'k3'),
    code('forbidden'),
  )
})

test('the last owner cannot be removed or demoted, and disabled staff are signed out', async () => {
  const { sim } = world()
  await sim.signIn('biz_a')
  const owner = (await sim.workspace()).employees[0]
  await assert.rejects(
    sim.act({ type: 'remove_employee', id: owner.id }, '1'),
    code('conflict', 'last_owner'),
  )
  await assert.rejects(
    sim.act({ type: 'save_employee', employee: { ...owner, role: 'agent' } }, '2'),
    code('conflict', 'last_owner'),
  )
  const manager = (await sim.workspace()).employees[1]
  await sim.signIn('biz_a', manager.id)
  await sim.signIn('biz_a')
  await sim.act({ type: 'save_employee', employee: { ...manager, state: 'disabled' } }, '3')
  await assert.rejects(sim.signIn('biz_a', manager.id), code('unauthorized'))
})

test('a new partner receives nothing until it consents, and can pause', async () => {
  const { sim } = world()
  await sim.register({
    type: 'individual',
    name: 'ورشة اختبار',
    city: 'الرياض',
    service: 'نجارة',
    email: 'a@example.com',
    phone: '0500000099',
  })
  assert.equal(sim.simulate('new_request'), null)
  await assert.rejects(
    sim.act({ type: 'set_receiving', receiving: true, reason: '' }, '1'),
    code('conflict', 'consent_required'),
  )
  await sim.act({ type: 'accept_opportunities' }, '2')
  assert.ok(sim.simulate('new_request'))
  await sim.act({ type: 'set_receiving', receiving: false, reason: 'إجازة' }, '3')
  assert.equal(sim.simulate('new_request'), null)
  await assert.rejects(
    sim.register({
      type: 'individual',
      name: 'ورشة',
      city: 'الرياض',
      service: 'نجارة',
      email: 'a@example.com',
      phone: '+966500000099',
    }),
    code('conflict', 'phone_taken'),
  )
})

test('assistant suggestions need approval and flag cases for a person', async () => {
  const { sim } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  let ws = await sim.act({ type: 'request_suggestion', requestId: id }, '1')
  const made = ws.suggestions[0]
  assert.equal(made.state, 'pending')
  assert.equal(made.source, 'rules-preview')
  ws = await sim.act(
    { type: 'decide_suggestion', id: made.id, approve: true, editedReply: 'رد معدل' },
    '2',
  )
  assert.equal(ws.suggestions[0].reply, 'رد معدل')
  assert.equal(ws.decisions[0].action, 'approved')
  assert.equal((await sim.get(id)).offers.length, 0, 'approving a reply never sends an offer by itself')
  await assert.rejects(
    sim.act({ type: 'decide_suggestion', id: made.id, approve: false, editedReply: '' }, '3'),
    code('conflict'),
  )
})

test('a dropped connection fails cleanly and keeps data; storage survives a reload', async () => {
  const { sim, clock, store } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  sim.offline = true
  await assert.rejects(
    sim.command(id, { type: 'send_offer', offer: offer(clock.now) }, 'x'),
    code('network'),
  )
  sim.offline = false
  await sim.command(id, { type: 'send_offer', offer: offer(clock.now) }, 'x')
  const reopened = world(store)
  assert.equal((await reopened.sim.get(id)).offers.length, 1)
})

test('search folds Arabic spelling and filters work under volume', async () => {
  const { sim } = world()
  await sim.signIn('biz_a')
  sim.generate(500)
  const page = await sim.list({ ...all, limit: 30 })
  assert.ok(page.total > 500)
  assert.equal(page.items.length, 30)
  const second = await sim.list({ ...all, limit: 30, offset: 30 })
  assert.equal(second.items.filter((r) => page.items.some((p) => p.id === r.id)).length, 0)
  const hit = await sim.list({ ...all, search: 'مكيف مايبرد'.replace('ماي', 'ما ي') })
  assert.ok(hit.total > 0)
  assert.ok((await sim.list({ ...all, city: 'جدة' })).items.every((r) => r.area.city === 'جدة'))
})

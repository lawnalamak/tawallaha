/** Exercise the same code challenge, cookie and team routes the portal uses. No message leaves the test. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Employee, workspace } from '../../shared/contracts/partner'
import { teamInvite } from '../../shared/contracts/partner/dispatch'
import { phoneStandIn } from './phone-standin.testing'
import { browser, EMAIL_A, EMAIL_B, fakeServer, ORIGIN, PHONE_B } from './testing'

const PHONE = '966500000091'
const OTHER = '966500000092'
const JOIN = '/team/join'
const ACT = '/workspace/actions'
const candidate: Employee = {
  id: 'from-screen',
  name: 'فني صيانة',
  role: 'technician',
  branchIds: [],
  state: 'invited',
  phone: PHONE,
}
type Tab = ReturnType<typeof browser>
const save = (tab: Tab, employee: Employee, key: string = crypto.randomUUID()) =>
  tab.post(ACT, { type: 'save_employee', employee }, { key })
const remove = (tab: Tab, id: string) =>
  tab.post(ACT, { type: 'remove_employee', id }, { key: crypto.randomUUID() })
const answer = (tab: Tab, inviteId: string, accept = true, key: string = crypto.randomUUID()) =>
  tab.post(JOIN, { inviteId, accept }, { key })

async function setup() {
  const wa = phoneStandIn(() => server.now(), { codes: true })
  const server = fakeServer(ORIGIN, { phone: { proofs: wa, home: '/' }, portalOffers: true })
  const owner = browser(server)
  await owner.signIn(EMAIL_A)
  const staff = browser(server)
  const roster = () => server.store.data().businesses.biz_a.employees
  async function invite(tab = owner, employee = candidate) {
    const response = await save(tab, employee)
    assert.equal(response.status, 200, JSON.stringify(response.body.error))
    return workspace.parse(response.body).employees.find((e) => e.phone === employee.phone)!
  }
  async function challenge(tab = staff, phone = PHONE) {
    const sent = await tab.post('/phone/code', { phone, consent: true })
    assert.equal(sent.status, 200)
    return { challengeId: sent.body.challengeId, code: wa.sent.at(-1)!.code }
  }
  async function login(tab = staff, phone = PHONE) {
    return tab.post('/phone/code/verify', await challenge(tab, phone))
  }
  async function prove(tab = staff, phone = PHONE) {
    const response = await login(tab, phone)
    assert.deepEqual([response.status, response.body.error], [404, 'no_partner'])
    assert.equal(await tab.whoAmI(), null)
    const list = await tab.get(JOIN)
    assert.equal(list.status, 200)
    return teamInvite.array().parse(list.body)
  }
  return { server, wa, owner, staff, roster, invite, challenge, login, prove }
}

test('only the OTP browser sees its invitations, then a single acceptance opens only the invited seat', async () => {
  const { server, wa, owner, staff, invite, challenge, login } = await setup()
  const seat = await invite()
  assert.equal(seat.state, 'invited')
  assert.notEqual(seat.id, candidate.id)
  assert.equal(wa.sent.length, 0)
  const proof = await challenge()
  const original = staff.flow
  assert.equal((await staff.get(JOIN)).status, 401)
  const other = browser(server)
  assert.equal((await other.post('/phone/code/verify', proof)).status, 403)
  const bad = { ...proof, code: proof.code === '000000' ? '111111' : '000000' }
  assert.equal((await staff.post('/phone/code/verify', bad)).status, 422)
  assert.equal((await staff.get(JOIN)).status, 401)
  assert.equal((await staff.post('/phone/code/verify', proof)).body.error, 'no_partner')
  assert.notEqual(staff.flow, original)
  other.flow = original
  assert.equal((await other.get(JOIN)).status, 401)
  assert.equal((await other.post('/phone/code/verify', proof)).status, 410)
  const list = teamInvite.array().parse((await staff.get(JOIN)).body)
  assert.equal(list.length, 1)
  const [{ inviteId, role, businessName }] = list
  const business = server.store.data().businesses.biz_a
  for (const secret of [business.business.contacts.whatsapp, business.employees[0].name, EMAIL_A]) {
    assert.ok(!JSON.stringify(list).includes(secret))
  }
  assert.deepEqual(
    [role, businessName],
    ['technician', server.store.data().businesses.biz_a.business.name],
  )
  assert.equal((await answer(other, inviteId)).status, 401)
  assert.equal((await staff.post(JOIN, { inviteId, accept: true })).status, 400)
  for (const extra of [{ role: 'owner' }, { phone: OTHER }, { businessId: 'biz_b' }]) {
    const res = await staff.post(JOIN, { inviteId, accept: true, ...extra }, { key: 'malformed' })
    assert.equal(res.status, 422)
  }
  const joined = await answer(staff, inviteId, true, 'answer')
  assert.equal(joined.status, 204)
  assert.ok(joined.setCookie?.includes('HttpOnly'))
  const me = await staff.whoAmI()
  assert.deepEqual([me?.businessId, me?.role, me?.employeeId], ['biz_a', 'technician', seat.id])
  const workspaceOfStaff = workspace.parse((await staff.get('/workspace')).body)
  assert.equal(workspaceOfStaff.loginEmail, null)
  assert.deepEqual(workspaceOfStaff.employees.map((e) => e.id), [seat.id])
  assert.equal(workspaceOfStaff.business.contacts.whatsapp, '')
  assert.equal(joined.body, undefined)
  assert.equal((await save(staff, candidate)).status, 403)
  assert.equal((await remove(staff, seat.id)).status, 403)
  assert.equal((await owner.whoAmI())?.role, 'owner')
  const again = await answer(staff, inviteId, true, 'answer')
  assert.deepEqual([again.status, again.setCookie], [204, null])
  assert.equal((await answer(staff, inviteId, false, 'answer')).status, 409)
  await staff.post('/session/end')
  assert.equal((await answer(staff, inviteId)).status, 401)
  assert.equal((await answer(staff, inviteId, true, 'answer')).setCookie, null)
  assert.equal(await staff.whoAmI(), null)
  assert.equal((await login()).status, 200)
  assert.equal((await staff.whoAmI())?.employeeId, seat.id)
})

test('each verified number sees only its own offers, and rejecting one business leaves another intact', async () => {
  const { server, owner, staff, invite, prove, roster } = await setup()
  const second = browser(server)
  await second.signIn(EMAIL_B)
  const first = await invite()
  await invite(second, { ...candidate, role: 'manager' })
  await invite(owner, { ...candidate, phone: OTHER, role: 'viewer' })
  const list = await prove()
  assert.deepEqual(list.map((i) => i.role).sort(), ['manager', 'technician'])
  const a = list.find((i) => i.role === 'technician')!
  const b = list.find((i) => i.role === 'manager')!
  const stranger = browser(server)
  const [other] = await prove(stranger, OTHER)
  assert.equal(other.role, 'viewer')
  assert.equal((await answer(stranger, a.inviteId)).status, 410)
  assert.equal((await answer(staff, a.inviteId, false, 'decline')).status, 204)
  assert.equal((await answer(staff, a.inviteId, false, 'decline')).status, 204)
  assert.equal((await answer(staff, a.inviteId)).status, 410)
  assert.deepEqual((await staff.get(JOIN)).body, [b])
  assert.equal(await staff.whoAmI(), null)
  assert.equal(
    roster().some((e) => e.id === first.id),
    false,
  )
  assert.equal((await answer(staff, b.inviteId)).status, 204)
  const me = await staff.whoAmI()
  assert.deepEqual([me?.businessId, me?.role], ['biz_b', 'manager'])
  assert.equal((await save(staff, candidate)).status, 403)
  assert.equal((await remove(staff, me!.employeeId)).status, 403)
  assert.equal((await remove(owner, me!.employeeId)).status, 404)
})

test('an invitation cannot change ownership, activate a seat, or import a branch from another tenant', async () => {
  const { server, owner, roster, invite } = await setup()
  const original = roster()[0]
  assert.equal((await save(owner, { ...candidate, role: 'owner' })).status, 403)
  assert.equal((await save(owner, { ...original, role: 'agent' })).status, 403)
  assert.equal((await save(owner, { ...original, phone: OTHER })).status, 403)
  assert.equal((await remove(owner, original.id)).status, 403)
  assert.equal((await save(owner, { ...original, name: 'اسم آخر' })).status, 200)
  assert.equal((await save(owner, { ...candidate, state: 'active' })).status, 422)
  assert.equal((await save(owner, { ...candidate, phone: 'abcdefgh' })).status, 422)
  const foreign = 'biz_b_branch'
  server.store.data().businesses.biz_b.branches.push({
    id: foreign,
    name: 'فرع آخر',
    city: 'الرياض',
    district: '',
    phone: '',
    active: true,
  })
  assert.equal((await save(owner, { ...candidate, branchIds: [foreign] })).status, 422)
  const seat = await invite()
  assert.equal((await save(owner, { ...seat, role: 'owner' })).status, 403)
  assert.equal((await save(owner, { ...seat, state: 'active' })).status, 409)
  assert.equal((await save(owner, { ...seat, id: 'other-id', phone: '٠٥٠٠٠٠٠٠٩١' })).status, 409)
  assert.equal(roster().filter((e) => e.phone === PHONE).length, 1)
})

test('retries do not replace a pending invitation, but editing its role withdraws the old one', async () => {
  const { owner, staff, prove } = await setup()
  const response = await save(owner, candidate, 'create')
  const seat = workspace.parse(response.body).employees.find((e) => e.phone === PHONE)!
  const [before] = await prove()
  assert.equal((await save(owner, candidate, 'create')).status, 200)
  assert.deepEqual((await staff.get(JOIN)).body, [before])
  assert.equal((await save(owner, { ...candidate, role: 'agent' }, 'create')).status, 409)
  assert.equal((await save(owner, { ...seat, role: 'viewer' })).status, 200)
  assert.equal((await answer(staff, before.inviteId)).status, 410)
  assert.deepEqual((await staff.get(JOIN)).body, [])
  const [after] = await prove()
  assert.notEqual(after.inviteId, before.inviteId)
  assert.equal(after.role, 'viewer')
  assert.equal((await remove(owner, seat.id)).status, 200)
  assert.equal((await answer(staff, after.inviteId)).status, 410)
})

test('a grant is revoked on sign-out, changing phones or expiry, even before scheduled cleanup', async () => {
  for (const method of ['sign-out', 'other-phone', 'expired']) {
    const { server, staff, invite, prove, challenge } = await setup()
    await invite()
    const [offer] = await prove()
    if (method === 'sign-out') await staff.post('/session/end')
    if (method === 'other-phone') await challenge(staff, OTHER)
    if (method === 'expired') server.clock.ahead += 5 * 60_000
    assert.equal((await staff.get(JOIN)).status, 401)
    assert.equal((await answer(staff, offer.inviteId)).status, 401)
    await server.store.purge(server.now())
    assert.deepEqual(server.store.data().joinProofs, {})
  }
})

test('the invitation itself can expire during a fresh OTP grant', async () => {
  const { server, staff, invite, prove } = await setup()
  await invite()
  server.clock.ahead += 7 * 24 * 3_600_000 - 30_000
  const [offer] = await prove()
  server.clock.ahead += 30_000
  assert.deepEqual((await staff.get(JOIN)).body, [])
  assert.equal((await answer(staff, offer.inviteId)).status, 410)
  await server.store.purge(server.now())
  assert.deepEqual(server.store.data().staffInvites, {})
})

test('two acceptances cannot attach the same number to two businesses', async () => {
  const { server, staff, invite, prove } = await setup()
  const second = browser(server)
  await second.signIn(EMAIL_B)
  await invite()
  await invite(second)
  const other = browser(server)
  const [first] = await prove()
  const [, last] = await prove(other)
  const results = await Promise.all([answer(staff, first.inviteId), answer(other, last.inviteId)])
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 409])
  const active = Object.values(server.store.data().businesses)
    .flatMap((b) => b.employees)
    .filter((e) => e.phone === PHONE && e.state === 'active')
  assert.equal(active.length, 1)
})

test('existing owner sign-in does not accept an invitation from a different business', async () => {
  const { server, owner, staff, invite, login } = await setup()
  await invite(owner, { ...candidate, phone: PHONE_B })
  assert.equal((await login(staff, PHONE_B)).status, 200)
  const me = await staff.whoAmI()
  assert.deepEqual([me?.businessId, me?.role], ['biz_b', 'owner'])
  assert.equal((await staff.get(JOIN)).status, 409)
  assert.equal(server.store.data().staff?.[PHONE_B], undefined)
})

test('disabling a member revokes phone, email and every old session, even after a new acceptance', async () => {
  const { server, owner, staff, invite, prove, roster } = await setup()
  const invited = await invite()
  const [before] = await prove()
  await answer(staff, before.inviteId)
  const active = roster().find((e) => e.id === invited.id)!
  const old = browser(server)
  old.cookie = staff.cookie
  await staff.whoAmI()
  const email = 'staff@demo.example'
  const start = await staff.post('/auth/email/link', { email })
  const linked = await staff.post('/auth/email/link/verify', {
    challengeId: start.body.challengeId,
    code: server.mailer.sent.at(-1)!.code,
  })
  assert.equal(linked.status, 204)
  assert.equal((await save(owner, { ...active, phone: OTHER })).status, 409)
  assert.equal((await save(owner, { ...active, state: 'disabled' })).status, 200)
  assert.equal(await staff.whoAmI(), null)
  assert.equal(server.store.data().emails[email], undefined)
  assert.equal(server.store.data().staff?.[PHONE], undefined)
  assert.equal((await save(owner, active)).status, 200)
  const [renewed] = await prove()
  assert.notEqual(renewed.inviteId, before.inviteId)
  assert.equal((await answer(staff, renewed.inviteId)).status, 204)
  const fresh = await staff.whoAmI()
  assert.notEqual(fresh?.employeeId, active.id)
  assert.equal(await old.whoAmI(), null)
  assert.equal((await remove(owner, fresh!.employeeId)).status, 200)
  assert.equal(await staff.whoAmI(), null)
})

test('a deployment without the OTP binding cannot offer team membership', async () => {
  const server = fakeServer(ORIGIN, { portalOffers: true })
  const owner = browser(server)
  await owner.signIn(EMAIL_A)
  assert.equal((await owner.get(JOIN)).status, 404)
  assert.equal((await save(owner, candidate)).status, 422)
})

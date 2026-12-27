import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partnerRequest, workspace } from '../../shared/contracts/partner'
import { createPartnerApi } from './api'
import { memoryStore } from './memory-store'
import {
  EMAIL_A,
  EMAIL_B,
  ORIGIN,
  PHONE_A,
  PHONE_B,
  browser,
  fakeMailer,
  fakePartnerRegistry,
  fakeRegistry,
  fakeServer,
  type FakeServer,
} from './testing'

const HOUR = 3_600_000
const NEW_A = 'req_biz_a_0'
const NEW_B = 'req_biz_b_0'

const offer = (server: FakeServer, price = 200) => ({
  type: 'send_offer',
  offer: {
    form: 'quick',
    kind: 'total',
    price,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(server.now() + 24 * HOUR).toISOString(),
    durationMinutes: 120,
    terms: '',
    warranty: '',
    validUntil: new Date(server.now() + 12 * HOUR).toISOString(),
    note: '',
    attachments: [],
  },
})
const offersOn = (server: FakeServer, id: string) =>
  server.registry.records.find((r) => r.view.id === id)!.view.offers.length
const member = (server: FakeServer, businessId: string, employeeId: string) =>
  server.store.data().businesses[businessId].employees.find((e) => e.id === employeeId)!

async function signedIn(server: FakeServer, email = EMAIL_A) {
  const tab = browser(server)
  assert.equal((await tab.signIn(email)).body.outcome, 'signed_in')
  return tab
}

// ---- 401 ------------------------------------------------------------------------------------

test('without a session every data route and write answers 401', async () => {
  const server = fakeServer()
  const tab = browser(server)
  for (const path of ['/workspace', '/dashboard', '/requests', `/requests/${NEW_A}`])
    assert.equal((await tab.get(path)).status, 401, path)
  const sent = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
  assert.equal(sent.status, 401)
  assert.equal(offersOn(server, NEW_A), 0)
  assert.deepEqual((await tab.get('/session')).body, null)
  tab.cookie = 'tw_partner=' + 'a'.repeat(64)
  assert.equal((await tab.get('/workspace')).status, 401)
})

test('signing out ends the session on the server, not only in the browser', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const kept = tab.cookie
  assert.equal((await tab.post('/session/end')).status, 204)
  assert.equal(tab.cookie, '')
  tab.cookie = kept
  assert.equal((await tab.get('/workspace')).status, 401)
})

test('a session expires, and a new sign-in replaces the old one', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const first = tab.cookie
  server.clock.ahead = 61_000
  await tab.signIn(EMAIL_A)
  assert.notEqual(tab.cookie, first)
  const old = browser(server)
  old.cookie = first
  assert.equal((await old.get('/workspace')).status, 401)
  server.clock.ahead = 13 * HOUR
  assert.equal((await tab.get('/workspace')).status, 401)
})

// ---- email sign-in --------------------------------------------------------------------------

test('the code is mailed, never returned, and the cookie is protected', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const known = await tab.post('/auth/email/start', { email: ' Owner@Demo.Example ' })
  const unknown = await browser(server).post('/auth/email/start', { email: 'nobody@demo.example' })
  assert.deepEqual(Object.keys(known.body).sort(), ['challengeId', 'expiresAt', 'resendAt'])
  assert.deepEqual(Object.keys(unknown.body).sort(), Object.keys(known.body).sort())
  assert.equal(server.mailer.sent.length, 2)
  const code = server.mailer.sent[0].code
  assert.match(code, /^\d{6}$/)
  assert.ok(!JSON.stringify(known.body).includes(code))
  assert.ok(!JSON.stringify(server.store.data().challenges).includes(code), 'stored hashed')

  const done = await tab.post('/auth/email/verify', { challengeId: known.body.challengeId, code })
  assert.deepEqual(done.body, { outcome: 'signed_in' })
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/partner/v1'])
    assert.ok(done.setCookie!.includes(flag), flag)
  assert.equal((await tab.whoAmI())!.businessId, 'biz_a')
  const token = tab.cookie.split('=')[1]
  assert.ok(!JSON.stringify(server.store.data().sessions).includes(token), 'stored hashed')
  const again = await tab.post('/auth/email/verify', { challengeId: known.body.challengeId, code })
  assert.equal(again.status, 410)
})

test('an address with no partner proves nothing more and opens no session', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const result = await tab.signIn('nobody@demo.example')
  assert.deepEqual(result.body, { outcome: 'no_partner', possibleDuplicate: false })
  assert.equal(tab.cookie, '')
})

test('wrong codes, waiting, hourly limit and expiry are enforced', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const { challengeId } = (await tab.post('/auth/email/start', { email: EMAIL_A })).body
  const code = server.mailer.sent[0].code
  const wrong = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < 4; i++) {
    const bad = await tab.post('/auth/email/verify', { challengeId, code: wrong })
    assert.deepEqual([bad.status, bad.body.error], [422, 'wrong_code'])
  }
  for (const tried of [wrong, code]) {
    const dead = await tab.post('/auth/email/verify', { challengeId, code: tried })
    assert.deepEqual([dead.status, dead.body.error], [429, 'too_many_attempts'])
  }
  const early = await tab.post('/auth/email/resend', { challengeId })
  assert.deepEqual([early.status, early.body.error], [429, 'resend_wait'])
  for (let i = 1; i < 5; i++) {
    server.clock.ahead += 61_000
    assert.equal((await tab.post('/auth/email/resend', { challengeId })).status, 200)
  }
  server.clock.ahead += 61_000
  const over = await tab.post('/auth/email/resend', { challengeId })
  assert.deepEqual([over.status, over.body.error], [429, 'send_limit'])
  server.clock.ahead += 11 * 60_000
  const late = await tab.post('/auth/email/verify', {
    challengeId,
    code: server.mailer.sent.at(-1)!.code,
  })
  assert.deepEqual([late.status, late.body.error], [410, 'code_expired'])
})

test('a mail failure is reported and leaves no code behind', async () => {
  const server = fakeServer()
  server.mailer.failing = true
  const tab = browser(server)
  assert.equal((await tab.post('/auth/email/start', { email: EMAIL_A })).status, 503)
  assert.deepEqual(server.store.data().challenges, {})
  server.mailer.failing = false
  assert.equal((await tab.post('/auth/email/start', { email: EMAIL_A })).status, 200)
})

test('a disabled member cannot sign in by email', async () => {
  const server = fakeServer()
  member(server, 'biz_a', 'biz_a_e1').state = 'disabled'
  const result = await browser(server).signIn(EMAIL_A)
  assert.deepEqual([result.status, result.body.error], [403, 'member_disabled'])
})

test('a partner verified by phone gets the same kind of session; no route opens one', async () => {
  const server = fakeServer()
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(PHONE_A))!.split(';')[0]
  assert.equal((await tab.whoAmI())!.businessId, 'biz_a')
  assert.equal(
    (await tab.get('/requests?limit=5&offset=0&bucket=all&sort=newest&search=&city=&branchId=')).status,
    200,
  )
  assert.equal(await server.api.sessionForVerifiedPhone('966599999999'), null)
  assert.equal((await browser(server).post('/auth/phone', { phone: PHONE_A })).status, 404)
})

test('a write from another origin is refused', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  for (const origin of ['https://evil.example', null]) {
    const sent = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1', origin })
    assert.equal(sent.status, 403)
    assert.equal((await tab.post('/auth/email/start', { email: EMAIL_B }, { origin })).status, 403)
  }
  assert.equal(offersOn(server, NEW_A), 0)
  assert.equal(server.mailer.sent.length, 1)
})

// ---- membership at the time of the write ----------------------------------------------------

test('a member disabled or removed after sign-in can no longer read or write', async () => {
  for (const change of ['disabled', 'removed'] as const) {
    const server = fakeServer()
    const tab = await signedIn(server)
    const business = server.store.data().businesses.biz_a
    if (change === 'disabled') member(server, 'biz_a', 'biz_a_e1').state = 'disabled'
    else business.employees = business.employees.filter((e) => e.id !== 'biz_a_e1')
    const sent = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
    assert.equal(sent.status, 401, change)
    assert.equal((await tab.get('/workspace')).status, 401, change)
    assert.equal(offersOn(server, NEW_A), 0, change)
  }
})

test('a changed role applies to the very next write', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  member(server, 'biz_a', 'biz_a_e1').role = 'viewer'
  const stale = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
  assert.deepEqual([stale.status, stale.body.error], [409, 'account_changed'])
  await tab.whoAmI()
  const refused = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k2' })
  assert.equal(refused.status, 403)
  assert.equal(offersOn(server, NEW_A), 0)
  assert.equal(member(server, 'biz_a', 'biz_a_e1').role, 'viewer')
})

// ---- two accounts ---------------------------------------------------------------------------

test('a screen drawn for one account cannot read or write as the other', async () => {
  const server = fakeServer()
  const a = await signedIn(server, EMAIL_A)
  const b = await signedIn(server, EMAIL_B)
  // Another tab signed in: the cookie changed, the screen's identity did not.
  a.cookie = b.cookie
  for (const [path, id] of [
    [`/requests/${NEW_A}/commands`, NEW_A],
    [`/requests/${NEW_B}/commands`, NEW_B],
  ]) {
    const sent = await a.post(path, offer(server), { key: 'k1' })
    assert.deepEqual([sent.status, sent.body.error], [409, 'account_changed'])
    assert.equal(offersOn(server, id), 0)
  }
  for (const path of ['/workspace', '/dashboard', `/requests/${NEW_B}`])
    assert.equal((await a.get(path)).status, 409, path)
})

test('a write must name the identity it was made for', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const sent = await tab.post(`/requests/${NEW_A}/commands`, offer(server), {
    key: 'k1',
    identity: null,
  })
  assert.deepEqual([sent.status, sent.body.error], [400, 'identity_required'])
  assert.equal(offersOn(server, NEW_A), 0)
})

// ---- isolation ------------------------------------------------------------------------------

test("another partner's request answers like one that never existed", async () => {
  const server = fakeServer()
  const b = await signedIn(server, EMAIL_B)
  const theirs = await b.get(`/requests/${NEW_A}`)
  const none = await b.get('/requests/req_missing')
  assert.deepEqual([theirs.status, theirs.body], [none.status, none.body])
  assert.equal(theirs.status, 404)
  const sent = await b.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
  assert.equal(sent.status, 404)
  assert.equal(offersOn(server, NEW_A), 0)
})

test('lists and counts hold only the signed-in business, without customer secrets', async () => {
  const server = fakeServer()
  const b = await signedIn(server, EMAIL_B)
  const list = await b.get('/requests?limit=50&offset=0&bucket=all&sort=newest&search=&city=&branchId=')
  assert.equal(list.body.total, 6)
  assert.ok(list.body.items.every((r: { id: string }) => r.id.startsWith('req_biz_b_')))
  const full = await b.get('/workspace')
  assert.equal(workspace.parse(full.body).business.id, 'biz_b')
  const a = await signedIn(server, EMAIL_A)
  const one = await a.get(`/requests/${NEW_A}`)
  const view = partnerRequest.parse(one.body)
  const record = server.registry.records.find((r) => r.view.id === NEW_A)!
  assert.ok(!JSON.stringify(view).includes(record.customer.phone))
  assert.ok(!JSON.stringify(view).includes(record.customer.location))
})

test('an employee limited to a branch sees no other branch', async () => {
  const server = fakeServer()
  server.store.data().emails['tech@demo.example'] = { businessId: 'biz_a', employeeId: 'biz_a_e3' }
  const tech = await signedIn(server, 'tech@demo.example')
  assert.equal((await tech.get('/requests/req_biz_a_8')).status, 404)
  assert.equal((await tech.get('/requests/req_biz_a_9')).status, 200)
  assert.ok(
    (await tech.get('/workspace')).body.services.every((s: { minPrice: number }) => s.minPrice === 0),
  )
})

// ---- offers ---------------------------------------------------------------------------------

test('an offer is stored once, however often it is sent with the same key', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const command = offer(server)
  const path = `/requests/${NEW_A}/commands`
  const [one, two] = await Promise.all([
    tab.post(path, command, { key: 'k1' }),
    tab.post(path, command, { key: 'k1' }),
  ])
  assert.deepEqual([one.status, two.status], [200, 200])
  assert.equal(partnerRequest.parse(two.body).state, 'offered')
  assert.equal(offersOn(server, NEW_A), 1)
  const changed = await tab.post(path, offer(server, 999), { key: 'k1' })
  assert.deepEqual([changed.status, changed.body.error], [409, 'key_reused'])
  const second = await tab.post(path, offer(server, 150), { key: 'k2' })
  assert.equal(second.status, 409)
  assert.equal(offersOn(server, NEW_A), 1)
})

test('two different offers racing for one request: one wins', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const path = `/requests/${NEW_A}/commands`
  const both = await Promise.all([
    tab.post(path, offer(server, 100), { key: 'x' }),
    tab.post(path, offer(server, 300), { key: 'y' }),
  ])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal(offersOn(server, NEW_A), 1)
})

test('a resend is recognised after the deadline; a first send is not accepted then', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const command = offer(server)
  await tab.post(`/requests/${NEW_A}/commands`, command, { key: 'k1' })
  server.clock.ahead = 11 * HOUR
  const overdue = server.registry.records.find((r) => r.view.id === 'req_biz_a_1')!
  overdue.view.respondBy = new Date(server.now() - 1).toISOString()
  assert.equal((await tab.post(`/requests/${NEW_A}/commands`, command, { key: 'k1' })).status, 200)
  const late = await tab.post('/requests/req_biz_a_1/commands', offer(server), { key: 'k2' })
  assert.equal(late.status, 410)
  assert.equal(offersOn(server, 'req_biz_a_1'), 0)
})

test('invalid offers and writes without a key are refused', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const path = `/requests/${NEW_A}/commands`
  assert.equal((await tab.post(path, offer(server))).status, 400)
  const past = offer(server)
  past.offer.startsAt = new Date(server.now() - HOUR).toISOString()
  assert.deepEqual((await tab.post(path, past, { key: 'k' })).body, { error: 'start_time' })
  assert.equal((await tab.post(path, { type: 'send_offer' }, { key: 'k' })).status, 422)
  assert.equal(offersOn(server, NEW_A), 0)
})

test('what this layer does not do yet says so and changes nothing', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const before = JSON.stringify(server.store.data())
  const act = await tab.post('/workspace/actions', { type: 'accept_opportunities' }, { key: 'k' })
  assert.deepEqual([act.status, act.body.error], [422, 'not_available'])
  const decline = await tab.post(
    `/requests/${NEW_A}/commands`,
    { type: 'decline', reason: '' },
    { key: 'k' },
  )
  assert.deepEqual([decline.status, decline.body.error], [422, 'not_available'])
  assert.equal(JSON.stringify(server.store.data()), before)
})

// ---- linking an email -----------------------------------------------------------------------

test('a partner who came by phone links an email and then signs in with it alone', async () => {
  const server = fakeServer()
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(PHONE_A))!.split(';')[0]
  await tab.whoAmI()
  const email = 'new@demo.example'
  const { challengeId } = (await tab.post('/auth/email/link', { email })).body
  const code = server.mailer.sent.at(-1)!.code
  // A linking code signs nobody in, and belongs to the session that asked.
  assert.equal((await browser(server).post('/auth/email/verify', { challengeId, code })).status, 410)
  const other = await signedIn(server, EMAIL_B)
  assert.equal((await other.post('/auth/email/link/verify', { challengeId, code })).status, 410)
  assert.equal((await tab.post('/auth/email/link/verify', { challengeId, code })).status, 204)
  assert.equal((await tab.get('/workspace')).body.loginEmail, email)
  assert.equal((await signedIn(server, email).then((t) => t.whoAmI()))!.businessId, 'biz_a')
})

test('an email that signs in another account cannot be linked, and a stale screen cannot link', async () => {
  const server = fakeServer()
  const a = await signedIn(server, EMAIL_A)
  server.clock.ahead = 61_000
  const { challengeId } = (await a.post('/auth/email/link', { email: EMAIL_B })).body
  const code = server.mailer.sent.at(-1)!.code
  const taken = await a.post('/auth/email/link/verify', { challengeId, code })
  assert.deepEqual([taken.status, taken.body.error], [409, 'email_taken'])
  const b = await signedIn(server, EMAIL_B)
  a.cookie = b.cookie
  const stale = await a.post('/auth/email/link', { email: 'x@demo.example' })
  assert.deepEqual([stale.status, stale.body.error], [409, 'account_changed'])
})

// ---- the request record ---------------------------------------------------------------------

const LIST = '/requests?limit=50&offset=0&bucket=all&sort=newest&search=&city=&branchId='

test('a record that cannot be reached is an error, never an empty list or zero counts', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  server.registry.down = true
  for (const path of ['/dashboard', LIST, `/requests/${NEW_A}`]) {
    const read = await tab.get(path)
    assert.deepEqual([read.status, read.body], [503, { error: 'unavailable' }], path)
  }
  const sent = await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
  assert.equal(sent.status, 503)
  // The account itself is the portal's own and still loads.
  assert.equal((await tab.get('/workspace')).status, 200)
  server.registry.down = false
  assert.equal((await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })).status, 200)
  assert.equal(offersOn(server, NEW_A), 1)
})

test('an answer outside the contract is a failure and nothing of it is shown', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  Object.assign(server.registry.records.find((r) => r.view.id === NEW_A)!.view, {
    customerPhone: '966511111111',
  })
  for (const path of [LIST, `/requests/${NEW_A}`, '/dashboard']) {
    const read = await tab.get(path)
    assert.equal(read.status, 503, path)
    assert.ok(!JSON.stringify(read.body).includes('966511111111'), path)
  }
})

test('a send whose answer is lost is applied once when resent with the same key', async () => {
  for (const fault of ['loseReply', 'failApply'] as const) {
    const server = fakeServer()
    const tab = await signedIn(server)
    const command = offer(server)
    const path = `/requests/${NEW_A}/commands`
    server.registry[fault] = true
    assert.equal((await tab.post(path, command, { key: 'k1' })).status, 503, fault)
    server.registry[fault] = false
    const again = await tab.post(path, command, { key: 'k1' })
    assert.equal(again.status, 200, fault)
    assert.equal(partnerRequest.parse(again.body).state, 'offered', fault)
    assert.equal(offersOn(server, NEW_A), 1, fault)
    const other = await tab.post(path, offer(server, 999), { key: 'k1' })
    assert.deepEqual([other.status, other.body.error], [409, 'key_reused'], fault)
  }
})

test('while one offer is on its way, a second one for the same request is not passed on', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const path = `/requests/${NEW_A}/commands`
  let release!: () => void
  server.registry.wait = new Promise((done) => (release = done))
  const first = tab.post(path, offer(server, 100), { key: 'x' })
  for (let i = 0; !server.registry.applyCalls; i++) {
    assert.ok(i < 200, 'the first offer never reached the record')
    await new Promise((done) => setTimeout(done, 5))
  }
  const second = await tab.post(path, offer(server, 300), { key: 'y' })
  assert.deepEqual([second.status, second.body.error], [409, 'in_progress'])
  release()
  assert.equal((await first).status, 200)
  assert.equal(server.registry.applyCalls, 1)
  assert.deepEqual(server.store.data().holds, {})
})

test('a refused send leaves no receipt and no hold behind', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  const past = offer(server)
  past.offer.startsAt = new Date(server.now() - HOUR).toISOString()
  await tab.post(`/requests/${NEW_A}/commands`, past, { key: 'k' })
  await tab.post(`/requests/${NEW_B}/commands`, offer(server), { key: 'k2' })
  assert.deepEqual([server.store.data().receipts, server.store.data().holds], [{}, {}])
  assert.equal(server.registry.applyCalls, 0)
})

// ---- a store with nothing in it --------------------------------------------------------------

const account = { name: 'ورشة التجربة', city: 'الرياض', service: 'تكييف', receiving: true }

function emptyServer() {
  const store = memoryStore({
    businesses: {},
    emails: {},
    sessions: {},
    challenges: {},
    sends: {},
    identities: {},
    receipts: {},
    holds: {},
    asked: {},
    sources: {},
  })
  const registry = fakeRegistry(Date.now)
  const mailer = fakeMailer()
  const api = createPartnerApi({
    store,
    requests: registry,
    mailer,
    origins: [ORIGIN],
    secret: 'test-only-secret',
  })
  const partners = fakePartnerRegistry()
  return { api, store, registry, partners, mailer, clock: { ahead: 0 }, now: Date.now }
}

test('nothing exists until WhatsApp verification names a partner', async () => {
  const server = emptyServer()
  const tab = browser(server)
  assert.equal(await server.api.sessionForVerifiedPhone(PHONE_A), null)
  assert.equal((await tab.signIn(EMAIL_A)).body.outcome, 'no_partner')
  assert.deepEqual(server.store.data().businesses, {})
  const cookie = await server.api.sessionForVerifiedPhone(PHONE_A, undefined, {
    ...account,
    consentedAt: null,
  })
  tab.cookie = cookie!.split(';')[0]
  await tab.whoAmI()
  const shown = workspace.parse((await tab.get('/workspace')).body)
  assert.deepEqual(
    [shown.business.name, shown.business.coverage[0].city, shown.business.fields],
    [account.name, account.city, [account.service]],
  )
  assert.equal(shown.business.verification.state, 'unverified')
  assert.deepEqual([shown.branches, shown.services, shown.notifications], [[], [], []])
  await server.api.sessionForVerifiedPhone(PHONE_A, undefined, { ...account, consentedAt: null })
  assert.equal(Object.keys(server.store.data().businesses).length, 1)
})

test('two accounts made from WhatsApp each reach only their own requests', async () => {
  const server = emptyServer()
  const tabs = []
  for (const phone of [PHONE_A, PHONE_B]) {
    const tab = browser(server)
    const cookie = await server.api.sessionForVerifiedPhone(phone, undefined, {
      ...account,
      consentedAt: new Date().toISOString(),
    })
    tab.cookie = cookie!.split(';')[0]
    await tab.whoAmI()
    tabs.push(tab)
  }
  const [a, b] = tabs
  const ids = async (tab: typeof a) =>
    (await tab.get(LIST)).body.items.map((r: { id: string }) => r.id).sort()
  assert.ok((await ids(a)).length && (await ids(a)).every((id: string) => id.startsWith('req_biz_a_')))
  assert.ok((await ids(b)).every((id: string) => id.startsWith('req_biz_b_')))
  assert.equal((await b.get(`/requests/${NEW_A}`)).status, 404)
})

// ---- expired leftovers -----------------------------------------------------------------------

test('cleaning removes what has expired and keeps what is still in use', async () => {
  const server = fakeServer()
  const tab = await signedIn(server)
  await tab.post(`/requests/${NEW_A}/commands`, offer(server), { key: 'k1' })
  await browser(server).post('/auth/email/start', { email: 'left@demo.example' })
  const counts = () => {
    const d = server.store.data()
    return [d.sessions, d.challenges, d.sends, d.receipts].map((x) => Object.keys(x).length)
  }
  assert.ok((await server.store.purge(server.now())) !== null)
  assert.deepEqual(counts(), [1, 1, 2, 1])
  await server.store.purge(server.now() + 2 * HOUR)
  assert.deepEqual(counts(), [1, 0, 0, 1])
  await server.store.purge(server.now() + 13 * HOUR)
  assert.deepEqual(counts(), [0, 0, 0, 1])
  assert.equal(await server.store.purge(server.now() + 8 * 24 * HOUR), null)
  assert.deepEqual(counts(), [0, 0, 0, 0])
  assert.equal(Object.keys(server.store.data().emails).length, 2)
})

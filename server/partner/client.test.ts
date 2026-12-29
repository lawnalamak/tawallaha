/** The portal's own HTTP client and session guard against this server layer. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PartnerError,
  identityKey,
  type RequestCommand,
  type Session,
} from '../../shared/contracts/partner'
import { guard, sessionReader } from '../../src/portals/partner/app/sessionGuard'
import { isUnsure } from '../../src/portals/partner/app/pending'
import { httpGateway } from '../../src/portals/partner/data/http'
import { EMAIL_A, EMAIL_B, ORIGIN, browser, fakeServer, keep, type FakeServer } from './testing'

/** `fetch` as one browser would do it: relative URL, Origin on writes, and the shared cookie. */
function fetchFrom(server: FakeServer, tab: ReturnType<typeof browser>): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers)
    const jar = [tab.cookie, tab.flow].filter(Boolean).join('; ')
    if (jar) headers.set('Cookie', jar)
    if (init?.method === 'POST') headers.set('Origin', ORIGIN)
    const response = await server.api.handle(new Request(ORIGIN + input, { ...init, headers }))
    const set = response.headers.get('Set-Cookie')
    if (set) keep(tab, set)
    return response
  }
}

async function portal(server: FakeServer) {
  const tab = browser(server)
  await tab.signIn(EMAIL_A)
  const gateway = httpGateway('', fetchFrom(server, tab), 3_600_000)
  const screen = (await gateway.session())!
  return { tab, gateway, screen }
}

const offer = (server: FakeServer): RequestCommand => ({
  type: 'send_offer',
  offer: {
    form: 'quick',
    kind: 'total',
    price: 200,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(server.now() + 86_400_000).toISOString(),
    durationMinutes: 120,
    terms: '',
    warranty: '',
    validUntil: new Date(server.now() + 43_200_000).toISOString(),
    note: '',
    attachments: [],
  },
})
const offers = (server: FakeServer) => server.registry.records.flatMap((r) => r.view.offers)
const changed = (error: unknown) =>
  error instanceof PartnerError && error.code === 'conflict' && error.message === 'account_changed'

test('the portal client reads the list and sends an offer through the server layer', async () => {
  const server = fakeServer()
  const { gateway, screen } = await portal(server)
  const bound = gateway.boundTo!(identityKey(screen)!)
  assert.equal((await bound.workspace()).business.id, 'biz_a')
  const query = {
    bucket: 'new',
    search: '',
    sort: 'deadline',
    city: '',
    branchId: '',
    limit: 5,
    offset: 0,
  } as const
  const first = (await bound.list(query)).items[0]
  const before = offers(server).length
  const sent = await bound.command(first.id, offer(server), 'key-1')
  assert.equal(sent.state, 'offered')
  assert.equal(offers(server).length, before + 1)
  assert.ok((await bound.dashboard()).counts.new >= 0)
})

test('an account switched between the check and the send is stopped by the server', async () => {
  const server = fakeServer()
  const { tab, gateway, screen } = await portal(server)
  const other = browser(server)
  await other.signIn(EMAIL_B)
  const before = offers(server).length
  let cookieSwapped = false
  // The screen's check passes, then another tab signs in before the write leaves.
  const bound = guard(
    gateway,
    identityKey(screen)!,
    async () => {
      const seen = await gateway.session()
      if (!cookieSwapped) {
        cookieSwapped = true
        tab.cookie = other.cookie
      }
      return seen
    },
    () => {},
  )
  await assert.rejects(bound.command('req_biz_b_0', offer(server), 'key-1'), changed)
  assert.equal(offers(server).length, before)
})

test('after the refusal the screen reads the session again, so it can switch', async () => {
  const server = fakeServer()
  const { tab, gateway, screen } = await portal(server)
  const other = browser(server)
  await other.signIn(EMAIL_B)
  const applied: (string | undefined)[] = []
  const read = sessionReader(
    () => gateway.session(),
    (s: Session | null) => applied.push(s?.businessId),
  )
  let checks = 0
  const bound = guard(
    gateway,
    identityKey(screen)!,
    async () => {
      // The first check still sees the old account; the switch happens right after it.
      if (checks++ === 0) {
        const seen = await read()
        tab.cookie = other.cookie
        return seen
      }
      return read()
    },
    () => {},
  )
  await assert.rejects(bound.command('req_biz_a_0', offer(server), 'key-1'), changed)
  assert.equal(applied.at(-1), 'biz_b')
})

test('an offer refused for a changed account keeps its key for a safe resend', () => {
  assert.equal(isUnsure(new PartnerError('conflict', 'account_changed')), true)
  assert.equal(isUnsure(new PartnerError('conflict', 'state')), false)
})

test('a route this layer does not have reads as "not available", never as "not yours"', async () => {
  const server = fakeServer()
  const { gateway, screen } = await portal(server)
  const bound = gateway.boundTo!(identityKey(screen)!)
  await assert.rejects(
    bound.openInvite('demo-invitation-000001'),
    (e: unknown) => e instanceof PartnerError && e.code === 'unavailable',
  )
})

test('the portal client accepts scoped staff workspaces after both reads and manager writes', async () => {
  for (const role of ['manager', 'agent', 'technician', 'viewer'] as const) {
    const server = fakeServer(ORIGIN, { portalOffers: true })
    const data = server.store.data()
    const record = data.businesses.biz_a
    const owner = record.employees[0]
    const me = record.employees[1]
    const phone = record.business.contacts.whatsapp
    owner.phone = phone
    owner.name = 'اسم مالك خاص'
    me.role = role
    me.branchIds = ['br_a1']
    const email = 'staff@example.test'
    data.emails[email] = { businessId: record.business.id, employeeId: me.id }
    const privateNote = 'مرجع خاص بالمالك'
    record.business.contacts.email = EMAIL_A
    record.business.contacts.phone = phone
    record.business.contacts.website = 'https://example.test/' + phone
    record.business.contacts.social = 'https://example.test/' + phone
    record.business.verification.documents.push({
      id: 'private-proof',
      name: 'owner.pdf',
      size: 42,
      type: 'application/pdf',
      url: 'https://example.test/private-proof',
    })
    record.business.verification.note = privateNote
    record.branches[0].phone = phone
    record.assistant.negotiationTerms = privateNote
    record.assistant.availabilityNote = privateNote
    record.timeOff.push({
      id: 'a',
      from: '2026-01-01',
      to: '2026-01-02',
      branchId: 'br_a1',
      note: privateNote,
    })
    record.timeOff.push({
      id: 'b',
      from: '2026-01-01',
      to: '2026-01-02',
      branchId: 'br_a2',
      note: privateNote,
    })
    const at = new Date().toISOString()
    record.tickets.push({
      id: 'owner',
      subject: 'طلب دعم',
      body: privateNote,
      requestId: null,
      state: 'open',
      at,
    })
    record.decisions.push({
      id: 'a',
      actor: owner.name,
      detail: privateNote,
      requestId: null,
      action: 'approved',
      at,
    })
    const tab = browser(server)
    await tab.signIn(email)
    const gateway = httpGateway('', fetchFrom(server, tab), 3_600_000)
    const client = gateway.boundTo!(identityKey(await gateway.session())!)
    const ws = await client.workspace()
    assert.equal(ws.loginEmail, email)
    assert.deepEqual(ws.employees, [me])
    assert.equal(ws.business.verification.state, record.business.verification.state)
    assert.deepEqual(ws.business.verification.documents, [])
    assert.deepEqual(
      ws.branches.map((branch) => branch.id),
      ['br_a1'],
    )
    assert.deepEqual(
      ws.timeOff.map((item) => item.id),
      ['a'],
    )
    assert.equal(ws.services[0].minPrice, role === 'manager' ? record.services[0].minPrice : 0)
    assert.equal(
      ws.assistant.maxDiscountPercent,
      role === 'manager' ? record.assistant.maxDiscountPercent : 0,
    )
    const write = { type: 'set_receiving', receiving: false, reason: privateNote } as const
    const responses = [ws]
    if (role === 'manager') {
      const changed = await client.act(write, 'pause')
      assert.equal(changed.business.receiving, false)
      responses.push(changed)
    } else {
      await assert.rejects(
        client.act(write, 'pause'),
        (e: unknown) => e instanceof PartnerError && e.code === 'forbidden',
      )
    }
    for (const visible of responses) {
      const body = JSON.stringify(visible)
      for (const hidden of [phone, owner.name, privateNote, EMAIL_A, 'private-proof', 'br_a2'])
        assert.ok(!body.includes(hidden), role)
    }
    // Redaction cannot destroy the source contact or the owner's documents.
    const primary = await portal(server)
    const original = await primary.gateway.workspace()
    assert.equal(original.loginEmail, EMAIL_A)
    assert.equal(original.business.contacts.whatsapp, phone)
    assert.equal(original.business.verification.documents[0].id, 'private-proof')
    assert.equal(original.employees[0].name, owner.name)
    assert.equal(original.tickets[0].body, privateNote)
    assert.equal(original.branches.length, 2)
  }
})

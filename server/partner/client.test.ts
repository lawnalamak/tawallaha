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

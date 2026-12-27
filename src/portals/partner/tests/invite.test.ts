import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  forgetDestination,
  rememberDestination,
  safeDestination,
  takeDestination,
} from '../app/destination'
import { offerArrived, readPending, savePending, clearPending, isUnsure } from '../app/pending'
import { httpGateway } from '../data/http'
import { DEMO_INVITE, DEMO_INVITE_EXPIRED } from '../data/simulator/gateway'
import { PartnerError } from '../../../../shared/contracts/partner'
import { fails, HOUR, offer, world } from './helpers'

const saved = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => void saved.set(k, v),
  removeItem: (k: string) => void saved.delete(k),
} as Storage
globalThis.sessionStorage = globalThis.localStorage
beforeEach(() => saved.clear())

const MINUTE = 60_000

test('only an internal request or invitation destination is kept', () => {
  assert.equal(safeDestination(`#/invite/${DEMO_INVITE}`), `invite/${DEMO_INVITE}`)
  assert.equal(safeDestination('#/requests/req_1'), 'requests/req_1')
  assert.equal(safeDestination('#/requests/req_1/offer?price=5'), 'requests/req_1/offer')
  for (const bad of [
    '',
    'https://evil.example/requests/1',
    '//evil.example',
    '#//evil.example',
    'javascript:alert(1)',
    '#/login',
    '#/business/team',
    '#/requests',
    '#/requests/../business',
    '#/requests/a%2F..%2Fb',
    '#/invite/short',
    `#/invite/${DEMO_INVITE}/more`,
  ])
    assert.equal(safeDestination(bad), null, bad)
})

test('a destination is used once, expires, and can be forgotten', () => {
  rememberDestination('#/requests/req_1', 0)
  assert.equal(takeDestination(29 * MINUTE), 'requests/req_1')
  assert.equal(takeDestination(29 * MINUTE), null)
  rememberDestination('#/requests/req_1', 0)
  assert.equal(takeDestination(31 * MINUTE), null)
  rememberDestination('#/requests/req_1', 0)
  forgetDestination()
  assert.equal(takeDestination(0), null)
})

test('a tampered stored destination is ignored', () => {
  rememberDestination('#/requests/req_1', 0)
  const [key] = saved.keys()
  saved.set(key, JSON.stringify({ path: 'https://evil.example', at: 0 }))
  assert.equal(takeDestination(0), null)
})

test('an invitation opens the same request for its own partner only', async () => {
  const { sim } = world()
  await fails(() => sim.openInvite(DEMO_INVITE), 'unauthorized')
  await sim.signIn('biz_a')
  const { requestId } = await sim.openInvite(DEMO_INVITE)
  assert.equal((await sim.get(requestId)).state, 'new')
  await sim.signIn('biz_b')
  await fails(() => sim.openInvite(DEMO_INVITE), 'not_found')
  await fails(() => sim.openInvite('unknown-invitation-code'), 'not_found')
  await fails(() => sim.get(requestId), 'not_found')
})

test('an expired invitation is refused unless the partner already offered', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  await fails(() => sim.openInvite(DEMO_INVITE_EXPIRED), 'expired')
  const { requestId } = await sim.openInvite(DEMO_INVITE)
  await sim.command(requestId, { type: 'send_offer', offer: offer(clock.now) }, 'k1')
  clock.now += 7 * HOUR
  await sim.signIn('biz_a')
  assert.equal((await sim.openInvite(DEMO_INVITE)).requestId, requestId)
})

test('an unanswered invitation expires with time', async () => {
  const { sim, clock } = world()
  clock.now += 7 * HOUR
  await sim.signIn('biz_a')
  await fails(() => sim.openInvite(DEMO_INVITE), 'expired')
})

test('a new opportunity comes with its own invitation', async () => {
  const { sim } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  assert.equal((await sim.openInvite(sim.inviteFor(id)!)).requestId, id)
})

test('repeating a sent offer with its key never adds a second one', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const { requestId } = await sim.openInvite(DEMO_INVITE)
  const command = { type: 'send_offer', offer: offer(clock.now) } as const
  await sim.command(requestId, command, 'same')
  sim.simulate('select_offer', requestId)
  const again = await sim.command(requestId, command, 'same')
  assert.equal(again.offers.length, 1)
  assert.equal(again.state, 'awaiting_approval')
})

test('an unconfirmed offer is remembered per partner, person and request', () => {
  const command = { type: 'send_offer', offer: offer(0) } as const
  const who = { businessId: 'biz_a', employeeId: 'e1', requestId: 'r1' }
  savePending(who, { key: 'k', command })
  assert.deepEqual(readPending(who), { key: 'k', command })
  assert.equal(readPending({ ...who, businessId: 'biz_b' }), null)
  assert.equal(readPending({ ...who, employeeId: 'e2' }), null)
  clearPending(who)
  assert.equal(readPending(who), null)
})

test('an offer that did arrive is recognised in the request', () => {
  const command = { type: 'send_offer', offer: offer(0) } as const
  assert.equal(offerArrived({ offers: [] }, command), false)
  const sent = {
    ...command.offer,
    id: 'o1',
    revision: 1,
    state: 'active' as const,
    sentAt: command.offer.startsAt,
  }
  assert.equal(offerArrived({ offers: [sent] }, command), true)
  assert.equal(offerArrived({ offers: [{ ...sent, price: sent.price + 1 }] }, command), false)
})

test('only answers that leave the outcome unknown keep the attempt', () => {
  for (const e of [
    new PartnerError('network'),
    new PartnerError('unavailable'),
    new PartnerError('invalid', 'bad_response'),
    new PartnerError('unauthorized'),
    new PartnerError('rate_limited'),
    new TypeError('x'),
  ])
    assert.equal(isUnsure(e), true, String(e))
  for (const e of [
    new PartnerError('conflict'),
    new PartnerError('expired'),
    new PartnerError('invalid'),
  ])
    assert.equal(isUnsure(e), false, e.code)
})

test('over HTTP a missing invitation route is not mistaken for a foreign invitation', async () => {
  const answer = (status: number, body: string) =>
    httpGateway('', async () => new Response(body, { status })).openInvite(DEMO_INVITE)
  await fails(() => answer(404, '<html>'), 'unavailable')
  await fails(() => answer(404, '{"error":"not_found"}'), 'not_found')
  await fails(() => answer(410, '{"error":"invite_expired"}'), 'expired')
  await fails(() => answer(200, '{"requestId":"r1","customerPhone":"9665"}'), 'unavailable')
  assert.deepEqual(await answer(200, '{"requestId":"r1"}'), { requestId: 'r1' })
})

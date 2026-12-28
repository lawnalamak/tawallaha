/** TA-17: what a write says about the offer its sender was looking at. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  countLost,
  keepSeen,
  leftBy,
  offerMark,
  offerMoved,
  partnerRequest,
  PartnerError,
  seenOffer,
  type Offer,
  type RequestCommand,
} from '../../../../shared/contracts/partner'
import { heldSeen } from '../app/counted'
import { httpGateway } from '../data/http'
import { offer as input, world } from './helpers'

const offer = (more: Partial<Offer> = {}): Offer => ({
  id: 'of_1',
  revision: 1,
  state: 'active',
  sentAt: '2027-01-01T10:00:00.000Z',
  form: 'quick',
  kind: 'total',
  price: 200,
  currency: 'SAR',
  extras: [],
  startsAt: '2027-01-02T10:00:00.000Z',
  durationMinutes: 60,
  terms: '',
  warranty: '',
  validUntil: '2027-01-03T10:00:00.000Z',
  note: '',
  attachments: [],
  ...more,
})

const send = (more: Partial<Offer> = {}): RequestCommand => {
  const { id, revision, state, sentAt, ...input } = offer(more)
  return { type: 'send_offer', offer: input } as RequestCommand
}
const withdraw: RequestCommand = { type: 'withdraw_offer', reason: 'x' }

test('the mark changes with the price, the state and each new revision, and shows none of them', () => {
  const mark = offerMark([offer()])
  assert.equal(offerMark([offer()]), mark)
  assert.notEqual(offerMark([offer({ price: 180 })]), mark)
  assert.notEqual(offerMark([offer({ state: 'withdrawn' })]), mark)
  assert.notEqual(offerMark([offer({ sentAt: '2027-01-01T11:00:00.000Z' })]), mark)
  assert.notEqual(offerMark([]), mark)
  // Only the latest offer counts, and the address it goes in does not carry the price.
  assert.equal(offerMark([offer({ price: 90, state: 'superseded' }), offer()]), mark)
  assert.match(mark, /^[0-9a-f]{16}$/)
})

test('leftBy: the latest offer is what this write would have left behind', () => {
  assert.equal(leftBy([offer()], send()), true)
  assert.equal(leftBy([offer()], send({ price: 180 })), false)
  assert.equal(leftBy([offer({ state: 'withdrawn' })], send()), false)
  assert.equal(leftBy([], send()), false)
  // A record that keeps no times: the price is what it can show.
  assert.equal(leftBy([offer({ startsAt: null, validUntil: null })], send()), true)
  assert.equal(leftBy([offer({ state: 'withdrawn' })], withdraw), true)
  assert.equal(leftBy([offer()], withdraw), false)
})

test('the simulator refuses a write over an offer the sender has not seen', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  const at = (price: number) => input(clock.now, price)
  const first = await sim.command(id, { type: 'send_offer', offer: at(200) }, 'a')
  const old = offerMark(first.offers)
  const down = { type: 'revise_offer', offer: at(180) } as const
  await sim.command(id, down, 'b', old)

  const changed = (e: unknown) =>
    e instanceof PartnerError && e.code === 'conflict' && e.message === 'offer_changed'
  await assert.rejects(sim.command(id, { type: 'revise_offer', offer: at(190) }, 'c', old), changed)
  await assert.rejects(sim.command(id, { type: 'withdraw_offer', reason: 'x' }, 'd', old), changed)
  // A resend of a write already applied is answered from the record.
  assert.equal((await sim.command(id, down, 'b', old)).offers.at(-1)!.price, 180)
})

test('the live gateway sends the mark in the address and rereads after a refusal', async () => {
  const sent: { url: URL; headers: Record<string, string> }[] = []
  const live = httpGateway('', (async (url: string, init: RequestInit) => {
    sent.push({
      url: new URL(url, 'https://portal.test'),
      headers: init.headers as Record<string, string>,
    })
    return Response.json({ error: 'offer_changed' }, { status: 409 })
  }) as typeof fetch)
  let reread = 0
  const stop = live.subscribe(() => void reread++)
  const withdraw = { type: 'withdraw_offer', reason: 'x' } as const
  for (const seen of ['mark', undefined])
    await assert.rejects(
      live.command('r1', withdraw, 'k', seen),
      (e: unknown) => e instanceof PartnerError && e.message === 'offer_changed',
    )
  stop()
  // Not a header of its own: the portal host passes only the headers it lists.
  assert.equal(sent[0]!.url.searchParams.get('offer'), 'mark')
  assert.equal(sent[1]!.url.search, '')
  assert.deepEqual(Object.keys(sent[0]!.headers), Object.keys(sent[1]!.headers))
  assert.equal(reread, 2)
})

test('TA-20: what a screen saw is the mark, and the record’s count when it gave one', () => {
  const offers = [offer()]
  const mark = offerMark(offers)
  assert.equal(seenOffer({ offers }), mark)
  assert.equal(seenOffer({ offers, offerRevision: 0 }), `${mark}.0`)
  assert.equal(seenOffer({ offers, offerRevision: 3 }), `${mark}.3`)

  assert.equal(offerMoved(`${mark}.3`, { offers, offerRevision: 3 }), false)
  assert.equal(offerMoved(`${mark}.3`, { offers, offerRevision: 4 }), true)
  assert.equal(offerMoved(`${mark}.3`, { offers: [offer({ price: 180 })], offerRevision: 3 }), true)
  // A count only one side has says nothing: the mark decides.
  assert.equal(offerMoved(mark, { offers, offerRevision: 3 }), false)
  assert.equal(offerMoved(`${mark}.3`, { offers }), false)
})

test('TA-20: the screen asks for the count, and reads an answer with or without it', async () => {
  const { sim, clock } = world()
  await sim.signIn('biz_a')
  const id = sim.simulate('new_request')!
  const view = await sim.command(id, { type: 'send_offer', offer: input(clock.now, 200) }, 'a')
  assert.ok(partnerRequest.safeParse(view).success)
  assert.ok(partnerRequest.safeParse({ ...view, offerRevision: 0 }).success)
  assert.ok(!partnerRequest.safeParse({ ...view, offerRevision: -1 }).success)
  assert.ok(!partnerRequest.safeParse({ ...view, offerRevision: 1.5 }).success)

  const asked: string[] = []
  const live = httpGateway('', (async (url: string) => {
    asked.push(url)
    return Response.json({ ...view, offerRevision: 1 })
  }) as typeof fetch)
  assert.equal((await live.get(id)).offerRevision, 1)
  assert.equal(new URL(asked[0]!, 'https://portal.test').searchParams.get('revision'), '1')
})

/* TA-21: a count the sender was shown stays a condition, whatever the record says afterwards. */

test('TA-21: a count that was shown and is gone is told apart from a record that never had one', () => {
  const offers = [offer()]
  const counted = seenOffer({ offers, offerRevision: 3 })
  assert.equal(countLost(counted, { offerRevision: undefined }), true)
  assert.equal(countLost(counted, { offerRevision: 3 }), false)
  assert.equal(countLost(counted, { offerRevision: 4 }), false)
  assert.equal(countLost(offerMark(offers), { offerRevision: undefined }), false)
})

test('TA-21: the same offer shown with a count holds the sender to it; nothing else is upgraded', () => {
  const offers = [offer()]
  const bare = seenOffer({ offers })
  const counted = seenOffer({ offers, offerRevision: 3 })
  assert.equal(keepSeen(bare, counted), counted)
  // A count once held is neither dropped nor replaced without a look.
  assert.equal(keepSeen(counted, bare), counted)
  assert.equal(keepSeen(counted, seenOffer({ offers, offerRevision: 5 })), counted)
  // Another offer is something to review, not to take over.
  assert.equal(keepSeen(bare, seenOffer({ offers: [offer({ price: 9 })], offerRevision: 3 })), bare)
})

test('TA-21: a page keeps the count it showed for a request, each request and business apart', () => {
  const offers = [offer()]
  const counted = seenOffer({ offers, offerRevision: 3 })
  assert.equal(heldSeen('b1', { id: 'r1', offers, offerRevision: 3 }), counted)
  assert.equal(heldSeen('b1', { id: 'r1', offers }), counted)
  assert.equal(heldSeen('b1', { id: 'r2', offers }), offerMark(offers))
  assert.equal(heldSeen('b2', { id: 'r1', offers }), offerMark(offers))
})

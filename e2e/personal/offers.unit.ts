/** لا يُنفَّذ قبول ولا موافقة على عرض تغيّر بعد أن رآه المستخدم. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  commandSchema,
  offerVersion,
  type CommandInput,
  type Offer,
} from '../../shared/contracts/personal'
import { apply } from '../../server/personal/commands'
import type { Storage as ServerStorage } from '../../server/personal/env'
import { emptyState } from '../../server/personal/state'
import { demoGateway, type Storage } from '../../src/portals/personal/data/demo'

const offer = (extra: Partial<Offer> = {}): Offer => ({
  id: 'o1',
  requestId: 'r1',
  provider: { name: 'مزود أ', verified: false },
  price: 280,
  currency: 'SAR',
  priceKind: 'total',
  fees: [],
  included: [],
  excluded: [],
  receivedAt: '2027-01-10T08:00:00.000Z',
  state: 'active',
  saved: false,
  ...extra,
})

test('نسخة العرض تتغير مع ما يلتزم به المستخدم وحده', () => {
  const seen = offerVersion(offer())
  assert.equal(offerVersion(offer({ saved: true, state: 'negotiating', distanceKm: 3 })), seen)
  for (const change of [
    { price: 281 },
    { fees: [{ label: 'زيارة', amount: 1 }] },
    { currency: 'USD' },
    { priceKind: 'visit' as const },
    { eta: 'غدًا' },
    { warranty: 'سنة' },
    { included: ['القطع'] },
    { excluded: ['القطع'] },
    { terms: 'لا استرجاع' },
    { validUntil: '2027-01-11T08:00:00.000Z' },
  ])
    assert.notEqual(offerVersion(offer(change)), seen, JSON.stringify(change))
})

function server(current: Offer) {
  const state = { ...emptyState(), offers: [current] }
  const context = {
    db: {} as ServerStorage,
    profile: { id: 'a', identity: 'a@example.com' },
    state,
    perHour: 60,
  }
  const run = (input: CommandInput) =>
    apply(context, commandSchema.parse({ ...input, id: crypto.randomUUID() }))
  return { state, run }
}
const reason = (expected: string) => (error: unknown) =>
  (error as { reason?: string }).reason === expected && (error as { status: number }).status === 400

test('الخادم يرفض فعلًا على نسخة غير التي رآها المستخدم أو على عرض لم يعد قائمًا', async () => {
  const seen = offerVersion(offer())
  const act = (current: Offer, action: 'accept' | 'discount', version?: string) =>
    server(current).run({ type: 'offer.action', offerId: 'o1', action, seen: version })
  await assert.rejects(act(offer({ price: 350 }), 'accept', seen), reason('changed'))
  await assert.rejects(act(offer({ price: 350 }), 'discount', seen), reason('changed'))
  await assert.rejects(act(offer(), 'accept'), reason('changed'))
  await assert.rejects(act(offer({ state: 'withdrawn' }), 'accept', seen), reason('changed'))
  await assert.rejects(
    act(offer({ validUntil: '2020-01-01T00:00:00.000Z' }), 'accept'),
    reason('changed'),
  )
  // لا شبكة مزودين مربوطة بعد: حتى المطابق لا يُنفَّذ.
  await assert.rejects(act(offer(), 'accept', seen), reason('unavailable'))
})

test('موافقة الحجز مربوطة بنسخة عرضها', async () => {
  const decide = (current: Offer, approve: boolean, version?: string) => {
    const env = server(current)
    env.state.approvals.push({
      id: 'p1',
      requestId: 'r1',
      offerId: 'o1',
      action: 'book',
      summary: 'حجز بمبلغ ٢٨٠',
      shares: [],
      createdAt: '2027-01-10T08:00:00.000Z',
      state: 'pending',
      ...(version ? { offerVersion: version } : {}),
    })
    return env.run({ type: 'approval.decide', approvalId: 'p1', approve })
  }
  const seen = offerVersion(offer())
  await assert.rejects(decide(offer({ price: 350 }), true, seen), reason('changed'))
  await assert.rejects(decide(offer({ state: 'withdrawn' }), true, seen), reason('changed'))
  await assert.rejects(decide(offer(), true), reason('changed'))
  await assert.rejects(decide(offer(), true, seen), reason('unavailable'))
  await assert.rejects(decide(offer({ price: 350 }), false, seen), reason('unavailable'))
})

function memory(): Storage {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => structuredClone(map.get(key)) as T | undefined,
    set: async (key, value) => void map.set(key, structuredClone(value)),
    del: async (key) => void map.delete(key),
  }
}

test('المحاكي: تغيّر السعر بعد طلب القبول يبطل الموافقة القديمة', async () => {
  const gateway = demoGateway(memory(), { arabic: () => true })
  const send = (input: CommandInput) =>
    gateway.send(commandSchema.parse({ ...input, id: crypto.randomUUID() }))
  const first = await send({ type: 'message.send', text: 'المكيف خربان', attachments: [] })
  const requestId = first.requests[0].id
  let snapshot = first
  for (let i = 0; i < 4; i++) snapshot = await gateway.simulate(requestId)
  const contact = snapshot.approvals.find((a) => a.state === 'pending')!
  await send({ type: 'approval.decide', approvalId: contact.id, approve: true })
  snapshot = await gateway.simulate(requestId)
  const chosen = snapshot.offers[0]
  const accept = { type: 'offer.action' as const, offerId: chosen.id, action: 'accept' as const }
  await assert.rejects(send({ ...accept, seen: 'نسخة أخرى' }))
  snapshot = await send({ ...accept, seen: offerVersion(chosen) })
  const book = snapshot.approvals.find((a) => a.action === 'book' && a.state === 'pending')!
  assert.equal(book.offerVersion, offerVersion(chosen))

  // طلب تخفيض ثم رد المزود بسعر جديد.
  await send({
    type: 'offer.action',
    offerId: chosen.id,
    action: 'discount',
    seen: offerVersion(chosen),
  })
  snapshot = await gateway.simulate(requestId)
  assert.notEqual(snapshot.offers.find((o) => o.id === chosen.id)!.price, chosen.price)
  assert.equal(snapshot.approvals.find((a) => a.id === book.id)!.state, 'expired')
  snapshot = await send({ type: 'approval.decide', approvalId: book.id, approve: true })
  assert.equal(snapshot.offers.find((o) => o.id === chosen.id)!.state, 'active')
  assert.equal(snapshot.appointments.length, 0)
})

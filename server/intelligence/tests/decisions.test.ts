import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankOffers, type Offer } from '../matching/rank.js'
import { inMemoryStore } from '../memory/store.js'
import { clampCounter, decideOnOffer } from '../negotiation/limits.js'
import { numberDrift } from '../translation/fidelity.js'

const NOW = '2026-12-26T12:00:00Z'
const offer = (id: string, o: Partial<Offer>): Offer => ({
  id,
  features: [],
  observedAt: NOW,
  currency: 'SAR',
  ...o,
})

test('total cost, not sticker price, decides the budget', () => {
  const out = rankOffers(
    [offer('cheap', { price: 1400, fees: 300 }), offer('full', { price: 1500, fees: 0 })],
    { maxPrice: 1500, currency: 'SAR' },
    NOW,
  )
  assert.deepEqual(
    out.ranked.map((r) => r.offer.id),
    ['full'],
  )
  assert.deepEqual(out.rejected[0]?.reasons, ['over_budget'])
})

test('cheapest offer missing a requirement is rejected', () => {
  const out = rankOffers(
    [offer('a', { price: 1 }), offer('b', { price: 9, features: ['warranty'] })],
    { mustHave: ['warranty'] },
    NOW,
  )
  assert.equal(out.ranked[0]?.offer.id, 'b')
})

test('unknown fees and old listings are reported', () => {
  const out = rankOffers([offer('a', { price: 5, observedAt: '2026-11-01T00:00:00Z' })], {}, NOW)
  assert.deepEqual(out.ranked[0]?.unknowns, ['fees', 'stale'])
})

test('negotiation respects the mandate', () => {
  const mandate = { currency: 'SAR', ceiling: 150, notifyAt: 150 }
  assert.equal(decideOnOffer(200, 'SAR', mandate), 'counter')
  assert.equal(decideOnOffer(150, 'SAR', mandate), 'notify_user')
  assert.equal(decideOnOffer(10, 'USD', mandate), 'ask_user')
  assert.equal(decideOnOffer(100, 'SAR', { ...mandate, autoAccept: true }), 'accept')
  assert.equal(clampCounter(500, mandate), 150)
})

test('memory is per user, expires and can be erased', async () => {
  const store = inMemoryStore()
  await store.remember({ userId: 'a', key: 'city', value: 'الرياض', source: 'stated' })
  await store.remember({ userId: 'a', key: 'tmp', value: 'x', source: 'stated', expiresAt: NOW })
  assert.deepEqual(await store.recall('a', NOW), { city: 'الرياض' })
  assert.deepEqual(await store.recall('b', NOW), {})
  await store.forget('a')
  assert.deepEqual(await store.recall('a', NOW), {})
})

test('translation keeps numbers', () => {
  assert.deepEqual(numberDrift('السعر ١,٥٠٠ الساعة ٥', 'قیمت 1500 وقت 5'), { lost: [], added: [] })
  assert.deepEqual(numberDrift('150 SAR', '105 SAR'), { lost: ['150'], added: ['105'] })
})

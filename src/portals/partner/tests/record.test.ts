/** Requests read from a record that keeps less than the simulator does. All data is made up. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Offer, OfferInput, PartnerRequest } from '../../../../shared/contracts/partner'
import { offerArrived } from '../app/pending'
import { expire } from '../domain/expiry'
import { listOf } from '../domain/views'
import { makeRequest } from '../data/simulator/seed'

const now = Date.parse('2026-12-27T10:00:00Z')
const fromRecord = (): PartnerRequest => {
  const { view } = makeRequest('biz_a', 'ac', 1, 'offered', now)
  const kept: Offer = {
    ...view.offers[0],
    startsAt: null,
    durationMinutes: null,
    validUntil: null,
    sentAt: null,
    slot: '28 ديسمبر 2026 الساعة 17:00',
  }
  return { ...view, area: { city: '', district: '' }, events: [], offers: [kept] }
}

test('an offer with no validity does not expire on its own', () => {
  const view = fromRecord()
  expire(view, now + 60_000)
  assert.deepEqual([view.state, view.offers[0].state], ['offered', 'active'])
})

test('an offer with no times never passes for the one just sent', () => {
  const view = fromRecord()
  const sent = {
    ...view.offers[0],
    startsAt: '2026-12-28T14:00:00.000Z',
    validUntil: '2026-12-28T10:00:00.000Z',
  } as unknown as OfferInput
  assert.equal(offerArrived(view, { type: 'send_offer', offer: sent }), false)
})

test('an unknown city is not offered as a filter', () => {
  const query = {
    bucket: 'all',
    search: '',
    sort: 'newest',
    city: '',
    branchId: '',
    limit: 20,
    offset: 0,
  } as const
  assert.deepEqual(listOf([fromRecord()], query, now).cities, [])
})

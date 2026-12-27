import test from 'node:test'
import assert from 'node:assert/strict'
import { REQUEST_STATES, businessPatch, partnerRequest } from '../../../../shared/contracts/partner'
import { ALLOWED, nextStep } from '../domain/machine'
import { confirmedValue, rates } from '../domain/metrics'
import { parseCatalog } from '../domain/catalog'
import { fromLocalInput, toLocalInput } from '../domain/time'
import { makeRequest } from '../data/simulator/seed'
import { ar } from '../i18n/ar'
import { en } from '../i18n/en'

test('closed states allow nothing but viewing', () => {
  for (const state of ['completed', 'cancelled', 'declined', 'expired', 'closed'] as const) {
    assert.deepEqual(ALLOWED[state], ['view'])
    assert.ok('done' in nextStep(state))
  }
  for (const state of REQUEST_STATES) assert.ok(ALLOWED[state])
})

test('rates are hidden when the sample is too small and value counts only confirmed full prices', () => {
  const now = Date.now()
  const one = makeRequest('biz_a', 'ac', 1, 'completed', now).view
  assert.deepEqual(rates([one]), { responseRate: null, winRate: null })
  const visit = makeRequest('biz_a', 'ac', 2, 'completed', now).view
  visit.offers[0].kind = 'visit'
  const running = makeRequest('biz_a', 'ac', 3, 'in_progress', now).view
  assert.deepEqual(confirmedValue([one, visit, running]), [
    { currency: 'SAR', amount: one.offers[0].price },
  ])
  assert.equal(rates([one, visit, running]).winRate, 1)
})

test('contracts refuse private or backend-owned fields', () => {
  const view = makeRequest('biz_a', 'ac', 1, 'offered', Date.now()).view
  assert.equal(partnerRequest.safeParse({ ...view, customerName: 'x' }).success, false)
  assert.equal(partnerRequest.safeParse({ ...view, competitorOffers: [] }).success, false)
  assert.equal(businessPatch.safeParse({ verification: { state: 'verified' } }).success, false)
  assert.equal(businessPatch.safeParse({ rating: { average: 5, count: 99 } }).success, false)
})

test('catalog import reads Arabic digits and reports bad lines', () => {
  const { rows, errors } = parseCatalog(
    'الاسم,السعر,الأقل\nتنظيف مكيف،١٢٠،١٠٠،للوحدة\nبدون سعر,abc\nأقل أعلى;10;20',
  )
  assert.deepEqual(rows, [
    { name: 'تنظيف مكيف', unit: 'للوحدة', price: 120, minPrice: 100, currency: 'SAR' },
  ])
  assert.deepEqual(errors, [3, 4])
})

test('appointment inputs are read as Riyadh time', () => {
  assert.equal(fromLocalInput('2027-01-10T12:00'), '2027-01-10T09:00:00.000Z')
  assert.equal(toLocalInput(Date.parse('2027-01-10T09:00:00Z')), '2027-01-10T12:00')
})

test('both languages have the same keys and no empty text', () => {
  const keys = (value: object, prefix = ''): string[] =>
    Object.entries(value).flatMap(([k, v]) => {
      if (typeof v === 'object') return keys(v as object, `${prefix}${k}.`)
      assert.ok(String(v).trim(), `${prefix}${k} is empty`)
      return [`${prefix}${k}`]
    })
  assert.deepEqual(keys(en), keys(ar))
})

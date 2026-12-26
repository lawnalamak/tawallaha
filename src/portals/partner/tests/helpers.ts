import assert from 'node:assert/strict'
import { memoryStore, SimulatorGateway } from '../data/simulator/gateway'
import { PartnerError, type ErrorCode, type OfferInput } from '../../../../shared/contracts/partner'

export const HOUR = 3_600_000

/** A simulator with a controllable clock. */
export function world(store = memoryStore()) {
  const clock = { now: Date.parse('2027-01-10T09:00:00Z') }
  const sim = new SimulatorGateway({ store, now: () => clock.now })
  return { sim, clock, store }
}

export const offer = (now: number, price = 200, over: Partial<OfferInput> = {}): OfferInput => ({
  form: 'quick',
  kind: 'total',
  price,
  currency: 'SAR',
  extras: [],
  startsAt: new Date(now + 24 * HOUR).toISOString(),
  durationMinutes: 60,
  terms: '',
  warranty: '',
  validUntil: new Date(now + 12 * HOUR).toISOString(),
  note: '',
  attachments: [],
  ...over,
})

export const all = {
  bucket: 'all',
  search: '',
  sort: 'deadline',
  city: '',
  branchId: '',
  limit: 100,
  offset: 0,
} as const

export const fails = (run: () => Promise<unknown>, code: ErrorCode) =>
  assert.rejects(run, (e: unknown) => e instanceof PartnerError && e.code === code)

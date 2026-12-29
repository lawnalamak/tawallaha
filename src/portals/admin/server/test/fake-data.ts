/** Invented records for tests and local trials only. Nothing outside `test/` imports this. */
import type { AiCall, Cost, Partner, ServiceRequest, User } from '../../../../../shared/contracts/admin/index.js'
import type { OverviewSources, SourceData } from '../ports.js'

/** Sits in every free-text and identity field: it must never reach a response. */
export const PRIVATE_TEXT = 'PRIVATE-FIXTURE-TEXT'

export function fakeRecords(now: number) {
  const at = now - 1_000
  const request = (id: string, status: ServiceRequest['status'], extra: Partial<ServiceRequest> = {}): ServiceRequest => ({
    id, userId: `U-${id}`, createdAt: at, updatedAt: at, status, category: 'plumbing', city: 'Riyadh', language: 'ar', need: PRIVATE_TEXT,
    priority: 'normal', version: 1, firstResponseMs: 2_000, offersCount: 1, costUsd: 0.5, retries: 0, stuckReason: PRIVATE_TEXT, ...extra,
  })
  const user = (id: string): User => ({
    id, name: 'PRIVATE-FIXTURE-NAME', phone: PRIVATE_TEXT, language: 'ar', country: 'SA', city: 'Riyadh', createdAt: at, lastActiveAt: at, status: 'active',
    requests: 1, costUsd: 1, complaints: 0, abuseFlags: 0, preferences: [PRIVATE_TEXT], version: 1,
  })
  const partner = (id: string, available: boolean): Partner => ({
    id, name: PRIVATE_TEXT, kind: 'company', guest: false, status: 'verified', available, city: 'Riyadh', coverage: ['Riyadh'], services: ['plumbing'],
    branches: 1, responseRate: 1, acceptRate: 1, completionRate: 1, rating: 5, complaints: 0, createdAt: at, lastResponseAt: at, suspendReason: PRIVATE_TEXT, version: 1,
  })
  const call: AiCall = { id: 'A-1', requestId: 'R-1', userId: 'U-R-1', at, model: 'fixture', promptVersion: 'v1', language: 'ar', dialect: 'najdi', tokensIn: 1, tokensOut: 1, costUsd: 0.1, latencyMs: 100, outcome: 'ok', userRating: 4 }
  const cost: Cost = { id: 'C-1', at, category: 'openai', amountUsd: 12.5, basis: 'demo', source: 'fixture' }
  return {
    requests: [request('R-1', 'new'), request('R-2', 'stuck'), request('R-3', 'completed', { completedAt: at })],
    users: [user('U-1'), user('U-2')],
    partners: [partner('P-1', true), partner('P-2', false), partner('P-3', false), partner('P-4', true), partner('P-5', false)],
    aiCalls: [call], costs: [cost],
  }
}

export function fakeSources(now: () => number, { empty = false } = {}): Required<Omit<OverviewSources, 'index' | 'contact'>> {
  const source = <K extends keyof ReturnType<typeof fakeRecords>>(key: K) => async (): Promise<SourceData<ReturnType<typeof fakeRecords>[K][number]>> =>
    ({ rows: empty ? [] : (fakeRecords(now())[key] as ReturnType<typeof fakeRecords>[K][number][]), asOf: now(), since: 0 })
  const requestDetail = async (id: string) => (id !== 'R-2' || empty ? {} : {
    contacts: [{ partnerId: 'P-1', partnerName: 'جهة وهمية', partnerKind: 'company' as const, status: 'delivered' as const, at: now() }],
    offers: [{ partnerName: 'جهة وهمية', partnerKind: 'company' as const, price: 150, currency: 'SAR', kind: 'total' as const, at: now() }],
    errors: [],
  })
  return { requests: source('requests'), users: source('users'), partners: source('partners'), aiCalls: source('aiCalls'), costs: source('costs'), requestDetail }
}

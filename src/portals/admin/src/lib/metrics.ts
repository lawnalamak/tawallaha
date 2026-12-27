import { ApiError, type AiCall, type Range, type Section, type ServiceRequest, type RecordRows } from '../../../../../shared/contracts/admin/index.js'

export const DAY = 86_400_000

export const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0)

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/**
 * Rows of a records section, or why there are none as an error a screen can show.
 * `from` is the oldest time the screen counts: a source that starts later cannot answer for it.
 */
export function rowsOf<T>(section: Section<T>, from = Infinity): T[] {
  if (section.state === 'ok' && section.since <= from) return section.rows
  throw new ApiError(section.state === 'forbidden' ? 'forbidden' : 'unavailable')
}

/** `null` when there is nothing to compare with, which the UI shows as no change line at all. */
export const growth = (current: number | null, previous: number | null) =>
  current === null || previous === null || previous === 0 ? null : (current - previous) / previous

export function perDay(times: readonly { at: number; value: number }[], range: Range) {
  const days: { day: number; value: number }[] = []
  for (let day = startOfDay(range.from); day < range.to; day = startOfDay(day + DAY + 3_600_000)) days.push({ day, value: 0 })
  const index = new Map(days.map((d, i) => [d.day, i]))
  for (const t of times) {
    const i = index.get(startOfDay(t.at))
    if (i !== undefined) days[i]!.value += t.value
  }
  return days
}

/** Demand per city and service against available verified partners; worst coverage first. */
export function coverageGaps(requests: readonly Pick<ServiceRequest, 'createdAt' | 'city' | 'category'>[], partners: readonly RecordRows['partners'][], since: number) {
  const demand = new Map<string, number>()
  for (const r of requests) if (r.createdAt >= since) demand.set(`${r.city}|${r.category}`, (demand.get(`${r.city}|${r.category}`) ?? 0) + 1)
  return [...demand]
    .map(([key, count]) => {
      const [city, category] = key.split('|') as [string, string]
      const supply = partners.filter((p) => p.status === 'verified' && p.available && p.coverage.includes(city) && p.services.includes(category)).length
      return { id: key, city, category, demand: count, supply, pressure: count / Math.max(supply, 0.5) }
    })
    .sort((a, b) => b.pressure - a.pressure)
}

export interface AiStats { key: string; calls: number; okRate: number; notUnderstood: number; wrong: number; unproven: number; failed: number; handoff: number; latencyMs: number; tokens: number; costPerRequest: number; costPerUser: number; rating: number | null }

export function aiStats(calls: readonly AiCall[], by: (c: AiCall) => string): AiStats[] {
  const groups = new Map<string, AiCall[]>()
  for (const call of calls) (groups.get(by(call)) ?? groups.set(by(call), []).get(by(call))!).push(call)
  return [...groups].map(([key, list]) => {
    const count = (outcome: AiCall['outcome']) => list.filter((c) => c.outcome === outcome).length
    const cost = sum(list.map((c) => c.costUsd))
    return {
      key, calls: list.length, okRate: count('ok') / list.length, notUnderstood: count('not_understood'), wrong: count('wrong_answer'),
      unproven: count('unproven_claim'), failed: count('failed'), handoff: count('handoff'), latencyMs: mean(list.map((c) => c.latencyMs))!,
      tokens: sum(list.map((c) => c.tokensIn + c.tokensOut)), costPerRequest: cost / new Set(list.map((c) => c.requestId)).size,
      costPerUser: cost / new Set(list.map((c) => c.userId)).size, rating: mean(list.filter((c) => c.userRating).map((c) => c.userRating!)),
    }
  }).sort((a, b) => b.calls - a.calls)
}

export function percentile(values: readonly number[], p: number) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!
}

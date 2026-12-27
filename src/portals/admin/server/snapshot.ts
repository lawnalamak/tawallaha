/**
 * `GET /snapshot`: reads the connected sources and answers with the overview's numbers only.
 * Source records are checked, counted here and dropped; none of them is ever part of a reply.
 */
import {
  buildOverview, overviewWindows, OVERVIEW_SOURCES, REQUEST_STATUSES,
  type Overview, type OverviewInput, type OverviewQuery, type OverviewSource, type Permission, type PeriodTally, type RequestTally, type UserTally,
} from '../../../../shared/contracts/admin/index.js'
import type { AdminServerOptions, OverviewSources, SourceData } from './ports.js'
import { isPartial, publishRows, RECORD_LISTS, stoppedBy, type RecordList } from './records.js'
import { isNotConnected, within } from './source.js'

/** Absent is allowed, and reported by the figure that needed it. Present and of the wrong type is a failure. */
const maybe = (check: (value: unknown) => boolean) => (value: unknown) => value === undefined || value === null || check(value)
const number = maybe(Number.isFinite)
const string = maybe((v) => typeof v === 'string')
const flag = maybe((v) => typeof v === 'boolean')

interface Plan {
  source: keyof OverviewSources
  /** On top of `dashboard.view`, which allows the counts. */
  needs?: Permission
  /** Every field that reaches a figure, so free text can never be summed into one. */
  valid: (row: any) => boolean
}

const PLAN: { [K in OverviewSource]: Plan } = {
  requests: {
    source: 'requests',
    valid: (r) => REQUEST_STATUSES.includes(r.status) && number(r.createdAt) && number(r.completedAt) && string(r.userId) &&
      number(r.firstResponseMs) && number(r.offersCount),
  },
  users: { source: 'users', valid: (u) => number(u.createdAt) },
  partners: { source: 'partners', valid: (p) => string(p.status) && flag(p.available) },
  ratings: { source: 'aiCalls', valid: (c) => Number.isFinite(c.at) && number(c.userRating) },
  costs: { source: 'costs', needs: 'finance.view', valid: (c) => Number.isFinite(c.at) && Number.isFinite(c.amountUsd) },
}

/** The source's answer, checked: a malformed one is a failure, never a partial count. */
function checked(data: SourceData<unknown>, plan: Plan, basis: AdminServerOptions['basis']): SourceData<any> {
  const bad = (row: any) =>
    typeof row !== 'object' || row === null || !plan.valid(row) ||
    // Demo money must never sit under a label that says the figures are real.
    (basis === 'actual' && row.basis === 'demo')
  if (!Array.isArray(data?.rows) || !Number.isFinite(data.asOf) || !Number.isFinite(data.since) || data.rows.some(bad))
    throw new Error(`malformed ${plan.source} source`)
  if (RECORD_LISTS.includes(plan.source as RecordList)) publishRows(plan.source as RecordList, data.rows, [])
  return data
}

const object = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('malformed tally')
  return value as Record<string, unknown>
}
const whole = (value: unknown) => {
  if (!Number.isInteger(value) || (value as number) < 0) throw new Error('malformed tally')
  return value as number
}
const amount = (value: unknown) => {
  if (!Number.isFinite(value)) throw new Error('malformed tally')
  return value as number
}
const numbers = <K extends string>(value: unknown, keys: readonly K[], check = whole) => {
  const from = object(value)
  return Object.fromEntries(keys.map((key) => [key, check(from[key])])) as Record<K, number>
}

const COUNTS = ['created', 'cancelled', 'closed', 'succeeded', 'responses', 'offers', 'users', 'conversations', 'completed', 'completions'] as const
const periodTally = (value: unknown): PeriodTally => ({ ...numbers(value, COUNTS), ...numbers(value, ['responseMs', 'completionMs'], amount) })

/** A source that counted for itself: every number is checked and copied, and nothing else of its answer is kept. */
const TALLY = {
  requests(value: unknown): RequestTally {
    const from = object(value)
    if (!Array.isArray(from.days)) throw new Error('malformed tally')
    const mix = object(from.mix)
    if (!Object.keys(mix).every((status) => (REQUEST_STATUSES as readonly string[]).includes(status))) throw new Error('malformed tally')
    return {
      ...numbers(value, ['total', 'open', 'stuck', 'undated', 'anonymous', 'unfinished', 'offerless', 'answered']),
      current: periodTally(from.current), previous: periodTally(from.previous),
      days: from.days.map((day): [number, number] => {
        if (!Array.isArray(day) || day.length !== 2) throw new Error('malformed tally')
        return [whole(day[0]), whole(day[1])]
      }),
      mix: numbers(mix, Object.keys(mix)),
    }
  },
  users: (value: unknown): UserTally => numbers(value, ['total', 'undated', 'current', 'previous']),
}

export async function overview(
  options: AdminServerOptions, permissions: readonly Permission[], params: URLSearchParams, links: Overview['links'], now: () => number,
): Promise<Overview> {
  const query = Object.fromEntries(['preset', 'from', 'to'].flatMap((key) => (params.has(key) ? [[key, params.get(key)]] : []))) as OverviewQuery
  // One moment for the whole reply, so that what a source counts is what is shown. A period that cannot be read is
  // refused before anything else is.
  const at = now()
  const windows = overviewWindows(query, at, options.utcOffsetMinutes)

  let stopped: Overview['stopped']
  async function read(name: OverviewSource, plan: Plan) {
    if (plan.needs && !permissions.includes(plan.needs)) return { state: 'forbidden' }
    const source = options.sources?.[plan.source]
    if (!source) return { state: 'not_connected' }
    try {
      if (typeof source === 'object') {
        const data = await within(() => source.figures(windows), options.sourceTimeoutMs)
        const { asOf, since, tally } = data ?? {}
        if (!Number.isFinite(asOf) || !Number.isFinite(since)) throw new Error(`malformed ${plan.source} source`)
        const refusing = stoppedBy(data.stopped)
        stopped ??= refusing
        return { state: 'ok', asOf, since, partial: isPartial(data as unknown as SourceData<unknown>), tally: TALLY[name as 'requests' | 'users'](tally) }
      }
      const data = await within(source as () => Promise<SourceData<unknown>>, options.sourceTimeoutMs)
      const { rows, asOf, since } = checked(data, plan, options.basis)
      return { state: 'ok', rows, asOf, since, partial: isPartial(data) }
    } catch (error) {
      if (isNotConnected(error)) return { state: 'not_connected' }
      options.onError?.(error)
      return { state: 'failed' }
    }
  }

  const entries = await Promise.all(OVERVIEW_SOURCES.map(async (name) => [name, await read(name, PLAN[name])] as const))
  const built = buildOverview(Object.fromEntries(entries) as unknown as OverviewInput, query, at, links, options.utcOffsetMinutes)
  return { ...built, ...(stopped && { stopped }) }
}

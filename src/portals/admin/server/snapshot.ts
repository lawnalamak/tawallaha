/**
 * `GET /snapshot`: reads the connected sources and answers with the overview's numbers only.
 * Source records are checked, counted here and dropped; none of them is ever part of a reply.
 */
import {
  buildOverview, periods, OVERVIEW_SOURCES, REQUEST_STATUSES,
  type Overview, type OverviewInput, type OverviewQuery, type OverviewSource, type Permission, type SourceState,
} from '../../../../shared/contracts/admin/index.js'
import type { AdminServerOptions, OverviewSources, SourceData } from './ports.js'
import { isPartial, publishRows, RECORD_LISTS, type RecordList } from './records.js'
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

export async function overview(
  options: AdminServerOptions, permissions: readonly Permission[], params: URLSearchParams, links: Overview['links'], now: () => number,
): Promise<Overview> {
  const query = Object.fromEntries(['preset', 'from', 'to'].flatMap((key) => (params.has(key) ? [[key, params.get(key)]] : []))) as OverviewQuery
  // A period that cannot be read is refused before anything else is.
  periods(query, now(), options.utcOffsetMinutes)

  async function read(plan: Plan): Promise<SourceState<any>> {
    if (plan.needs && !permissions.includes(plan.needs)) return { state: 'forbidden' }
    const source = options.sources?.[plan.source] as (() => Promise<SourceData<unknown>>) | undefined
    if (!source) return { state: 'not_connected' }
    try {
      const data = await within(source, options.sourceTimeoutMs)
      const { rows, asOf, since } = checked(data, plan, options.basis)
      return { state: 'ok', rows, asOf, since, partial: isPartial(data) }
    } catch (error) {
      if (isNotConnected(error)) return { state: 'not_connected' }
      options.onError?.(error)
      return { state: 'failed' }
    }
  }

  const entries = await Promise.all(OVERVIEW_SOURCES.map(async (name) => [name, await read(PLAN[name])] as const))
  return buildOverview(Object.fromEntries(entries) as unknown as OverviewInput, query, now(), links, options.utcOffsetMinutes)
}

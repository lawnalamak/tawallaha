/**
 * The overview's definitions, used by the server and by the demo so that both count the same way.
 * The reply holds numbers, dates and known words only: no records, identifiers or free text.
 */
import { ApiError } from './api.js'
import type { Permission } from './permissions.js'
import { ATTENTION, REQUEST_STATUSES, TERMINAL, type RequestStatus } from './statuses.js'
import type { PartnerRow, RequestRow, Unavailable, UserRow } from './records.js'
import type { AiCall, Cost } from './types.js'

export const DAY = 86_400_000
/** Business days are Riyadh days unless the host says otherwise; Riyadh has no daylight saving. */
export const RIYADH_OFFSET_MINUTES = 180
export const MAX_CUSTOM_DAYS = 366

export interface Range { from: number; to: number }
export const PRESETS = ['today', 'yesterday', 'week', 'month', 'custom'] as const
export type Preset = (typeof PRESETS)[number]
/** `from` and `to` are calendar days (`YYYY-MM-DD`, both included) and apply to `custom` only. */
export interface OverviewQuery { preset?: Preset; from?: string; to?: string }

/** The only fields the figures are computed from. A source may lack any but a request's status. */
export interface SourceRows {
  requests: Pick<RequestRow, 'userId' | 'createdAt' | 'completedAt' | 'status' | 'firstResponseMs' | 'offersCount'>
  users: Pick<UserRow, 'createdAt'>
  partners: Pick<PartnerRow, 'status' | 'available'>
  ratings: Pick<AiCall, 'at' | 'userRating'>
  costs: Pick<Cost, 'at' | 'amountUsd' | 'basis'>
}
export const OVERVIEW_SOURCES = ['requests', 'users', 'partners', 'ratings', 'costs'] as const
export type OverviewSource = (typeof OVERVIEW_SOURCES)[number]

/**
 * `since`: records are complete from this time (0 = all); still-open ones are included however old. `partial`: only
 * some of the records could be read, so nothing is counted from them.
 */
export type SourceState<T> =
  | { state: 'ok'; rows: readonly T[]; asOf: number; since: number; partial?: boolean }
  | { state: 'forbidden' | 'not_connected' | 'failed' }
export type OverviewInput = { [K in OverviewSource]: SourceState<SourceRows[K]> }

/** Why there is no figure. None of these is a zero. `not_provided`: the source lacks a field the figure needs. */
export type Gap = 'forbidden' | 'not_connected' | 'failed' | 'partial' | 'uncovered' | 'empty' | 'not_provided'
/** `value: null` = nothing to average. `previous: null` = nothing to compare with. */
export type Figure = { state: 'ok'; value: number | null; previous: number | null } | { state: Gap }
export type FigureKey =
  | 'open' | 'stuck' | 'partners' | 'availablePartners'
  | 'requests' | 'completed' | 'cancelled' | 'successRate' | 'responseMs' | 'completionMs' | 'offers'
  | 'newUsers' | 'activeUsers' | 'conversations' | 'satisfaction'
  | 'costToday' | 'costMonth' | 'cost'

export type LinkTarget = 'requests' | 'urgent' | 'users' | 'partners' | 'finance' | 'ai'
export type LinkState = 'open' | 'forbidden' | Unavailable
const LINK_PERMISSION: Record<LinkTarget, Permission> = {
  requests: 'requests.view', urgent: 'requests.view', users: 'users.view', partners: 'partners.view', finance: 'finance.view', ai: 'ai.view',
}
/** A missing permission is reported before a missing screen: waiting will not fix it. */
export function linkStates(permissions: readonly Permission[], screen: (target: LinkTarget) => 'open' | Unavailable): Record<LinkTarget, LinkState> {
  return Object.fromEntries((Object.keys(LINK_PERMISSION) as LinkTarget[]).map((t) =>
    [t, permissions.includes(LINK_PERMISSION[t]) ? screen(t) : 'forbidden'])) as Record<LinkTarget, LinkState>
}

export interface Overview {
  /** The exact boundaries counted, so that a list opened from a figure shows the same records. */
  period: Range
  previous: Range
  figures: Record<FigureKey, Figure>
  daily: { state: 'ok'; days: { day: string; from: number; to: number; count: number }[] } | { state: Gap }
  statusMix: { state: 'ok'; counts: { status: RequestStatus; count: number }[] } | { state: Gap }
  /** Sources that could not be read. */
  down: { source: OverviewSource; reason: 'not_connected' | 'failed' }[]
  links: Record<LinkTarget, LinkState>
  /** Age of the oldest source shown; `null` when none answered. */
  asOf: number | null
}

const startOfDay = (t: number, offset: number) => Math.floor((t + offset) / DAY) * DAY - offset
const dayName = (t: number, offset: number) => new Date(t + offset).toISOString().slice(0, 10)

function calendarDay(text: string | undefined, offset: number) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(text ?? '') ? Date.parse(`${text}T00:00:00Z`) : NaN
  // 30 February parses as a date in March: not the day that was asked for.
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== text) throw new ApiError('invalid')
  return t - offset
}

/** The calendar day a moment falls on, as the date inputs and `OverviewQuery` write it. */
export const businessDay = (t: number, offsetMinutes = RIYADH_OFFSET_MINUTES) => dayName(t, offsetMinutes * 60_000)

/** The selected period and the equal period before it, aligned on the same hours. */
export function periods(query: OverviewQuery, now: number, offsetMinutes = RIYADH_OFFSET_MINUTES): { current: Range; previous: Range } {
  const offset = offsetMinutes * 60_000
  const preset = query.preset ?? 'today'
  if (!PRESETS.includes(preset)) throw new ApiError('invalid')
  const today = startOfDay(now, offset)
  let current: Range
  let shift: number
  if (preset === 'custom') {
    current = { from: calendarDay(query.from, offset), to: calendarDay(query.to, offset) + DAY }
    shift = current.to - current.from
    if (shift <= 0 || shift > MAX_CUSTOM_DAYS * DAY) throw new ApiError('invalid')
  } else if (preset === 'yesterday') {
    current = { from: today - DAY, to: today }
    shift = DAY
  } else {
    const days = preset === 'week' ? 7 : preset === 'month' ? 30 : 1
    current = { from: today - (days - 1) * DAY, to: now + 1 }
    shift = days * DAY
  }
  return { current, previous: { from: current.from - shift, to: current.to - shift } }
}

const inside = (t: number | undefined, r: Range) => t !== undefined && t !== null && t >= r.from && t < r.to
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const mean = (values: number[]) => (values.length ? sum(values) / values.length : null)

function gap(source: SourceState<unknown>, from = Infinity): Gap | undefined {
  if (source.state !== 'ok') return source.state
  if (source.partial) return 'partial'
  if (source.since > from) return 'uncovered'
  return source.rows.length ? undefined : 'empty'
}
const rowsOf = <T,>(source: SourceState<T>): readonly T[] => (source.state === 'ok' ? source.rows : [])
const has = <T,>(value: T | undefined | null): value is T => value !== undefined && value !== null
/** Why the records cannot give a figure that needs these fields. A count over records lacking one would be short. */
function lacking<T>(source: SourceState<T>, needs: readonly ((rows: readonly T[]) => boolean)[]): Gap | undefined {
  const rows = rowsOf(source)
  return needs.every((provided) => provided(rows)) ? undefined : 'not_provided'
}
/** Every record has it. */
const each = <T,>(key: keyof T) => (rows: readonly T[]) => rows.every((row) => has(row[key]))
/** Some record has it: enough to average over those that do. */
const some = <T,>(key: keyof T) => (rows: readonly T[]) => rows.some((row) => has(row[key]))

export function buildOverview(
  input: OverviewInput, query: OverviewQuery, now: number, links: Overview['links'], offsetMinutes = RIYADH_OFFSET_MINUTES,
): Overview {
  const offset = offsetMinutes * 60_000
  const { current, previous } = periods(query, now, offsetMinutes)
  const today = startOfDay(now, offset)
  const requests = rowsOf(input.requests)
  const partners = rowsOf(input.partners)

  type Requests = SourceRows['requests']
  const dated = each<Requests>('createdAt')
  const byUser = each<Requests>('userId')
  // A completion time is missing only if something was completed without one.
  const finished = (rows: readonly Requests[]) => rows.every((r) => r.status !== 'completed' || has(r.completedAt))

  /** A figure for the present moment: no period, so nothing to compare with. */
  const nowFigure = <T,>(source: SourceState<T>, value: number, needs: ((rows: readonly T[]) => boolean)[] = []): Figure => {
    const missing = gap(source) ?? lacking(source, needs)
    return missing ? { state: missing } : { state: 'ok', value, previous: null }
  }
  const periodFigure = <T,>(source: SourceState<T>, count: (range: Range) => number | null, needs: ((rows: readonly T[]) => boolean)[], range = current, before: Range | null = previous): Figure => {
    const missing = gap(source, range.from) ?? lacking(source, needs)
    if (missing) return { state: missing }
    return { state: 'ok', value: count(range), previous: before && !gap(source, before.from) ? count(before) : null }
  }

  const created = (r: Range) => requests.filter((x) => inside(x.createdAt, r))
  const completed = (r: Range) => requests.filter((x) => inside(x.completedAt, r))
  const ofRequests = (count: (range: Range) => number | null, ...needs: ((rows: readonly Requests[]) => boolean)[]) =>
    periodFigure(input.requests, count, needs)
  const cost = (r: Range) => sum(rowsOf(input.costs).filter((c) => inside(c.at, r)).map((c) => c.amountUsd))
  const offers = each<Requests>('offersCount')

  const figures: Overview['figures'] = {
    open: nowFigure(input.requests, requests.filter((r) => !TERMINAL.includes(r.status)).length),
    stuck: nowFigure(input.requests, requests.filter((r) => ATTENTION.includes(r.status)).length),
    partners: nowFigure(input.partners, partners.length),
    availablePartners: nowFigure(input.partners, partners.filter((p) => p.available && p.status === 'verified').length, [each('available'), each('status')]),
    requests: ofRequests((r) => created(r).length, dated),
    completed: ofRequests((r) => completed(r).length, finished),
    cancelled: ofRequests((r) => created(r).filter((x) => x.status === 'cancelled').length, dated),
    successRate: ofRequests((r) => {
      const closed = created(r).filter((x) => TERMINAL.includes(x.status) || x.status === 'stuck')
      return closed.length ? closed.filter((x) => x.status === 'completed').length / closed.length : null
    }, dated),
    responseMs: ofRequests((r) => mean(created(r).map((x) => x.firstResponseMs).filter(has)), dated, some('firstResponseMs')),
    completionMs: ofRequests((r) => mean(completed(r).filter((x) => has(x.createdAt)).map((x) => x.completedAt! - x.createdAt!)), dated, finished),
    offers: ofRequests((r) => sum(created(r).map((x) => x.offersCount!)), dated, offers),
    activeUsers: ofRequests((r) => new Set(created(r).map((x) => x.userId)).size, dated, byUser),
    conversations: ofRequests((r) => new Set(created(r).map((x) => `${x.userId}:${startOfDay(x.createdAt!, offset)}`)).size, dated, byUser),
    newUsers: periodFigure(input.users, (r) => rowsOf(input.users).filter((u) => inside(u.createdAt, r)).length, [each('createdAt')]),
    satisfaction: periodFigure(input.ratings, (r) => mean(rowsOf(input.ratings).filter((c) => c.userRating && inside(c.at, r)).map((c) => c.userRating!)), []),
    costToday: periodFigure(input.costs, cost, [], { from: today, to: now + 1 }, null),
    costMonth: periodFigure(input.costs, cost, [], { from: today - 29 * DAY, to: now + 1 }, null),
    cost: periodFigure(input.costs, cost, []),
  }

  return {
    period: current,
    previous,
    figures,
    daily: daily(input.requests, current, now, offset),
    statusMix: statusMix(input.requests, current),
    down: OVERVIEW_SOURCES.flatMap((source) => {
      const { state } = input[source]
      return state === 'not_connected' || state === 'failed' ? [{ source, reason: state }] : []
    }),
    links,
    asOf: OVERVIEW_SOURCES.reduce<number | null>((oldest, source) => {
      const s = input[source]
      return s.state === 'ok' ? Math.min(oldest ?? Infinity, s.asOf) : oldest
    }, null),
  }
}

/** Short periods are drawn over the last 14 days. Days before the source starts are left out, not drawn as empty. */
function daily(source: SourceState<SourceRows['requests']>, period: Range, now: number, offset: number): Overview['daily'] {
  if (source.state !== 'ok' || source.partial || !source.rows.length) return { state: gap(source)! }
  if (!source.rows.every((r) => has(r.createdAt))) return { state: 'not_provided' }
  const wanted = period.to - period.from < 14 * DAY ? { from: startOfDay(now, offset) - 13 * DAY, to: now + 1 } : period
  // The first day the source holds from its very beginning.
  const covered = startOfDay(source.since + DAY - 1, offset)
  const days: { day: string; from: number; to: number; count: number }[] = []
  for (let from = Math.max(wanted.from, source.since > wanted.from ? covered : wanted.from); from < wanted.to; from += DAY)
    days.push({ day: dayName(from, offset), from, to: from + DAY, count: source.rows.filter((r) => inside(r.createdAt, { from, to: from + DAY })).length })
  return days.length ? { state: 'ok', days } : { state: 'uncovered' }
}

function statusMix(source: SourceState<SourceRows['requests']>, period: Range): Overview['statusMix'] {
  const missing = gap(source, period.from) ?? lacking(source, [each<SourceRows['requests']>('createdAt')])
  if (missing) return { state: missing }
  const inPeriod = rowsOf(source).filter((r) => inside(r.createdAt, period))
  return { state: 'ok', counts: REQUEST_STATUSES.map((status) => ({ status, count: inPeriod.filter((r) => r.status === status).length })).filter((c) => c.count > 0) }
}

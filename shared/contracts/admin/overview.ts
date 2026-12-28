/**
 * The overview's definitions, used by the server and by the demo so that both count the same way.
 * The reply holds numbers, dates and known words only: no records, identifiers or free text.
 */
import { ApiError } from './api.js'
import type { Stopped } from './paging.js'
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
type Read = { state: 'ok'; asOf: number; since: number; partial?: boolean }
type Unread = { state: 'forbidden' | 'not_connected' | 'failed' }
export type SourceState<T> = (Read & { rows: readonly T[] }) | Unread
/** A source that counted its records itself and sends only the numbers. */
export type TallyState<T> = (Read & { tally: T }) | Unread
export type OverviewInput = Omit<{ [K in OverviewSource]: SourceState<SourceRows[K]> }, 'requests' | 'users'> & {
  requests: SourceState<SourceRows['requests']> | TallyState<RequestTally>
  users: SourceState<SourceRows['users']> | TallyState<UserTally>
}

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
  /** A source's events are being refused. Given to the owner alone. */
  stopped?: Stopped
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
const per = (total: number, count: number) => (count ? total / count : null)
const has = <T,>(value: T | undefined | null): value is T => value !== undefined && value !== null

/** What the overview counts over: the period, the one before it, and the days of the chart. */
export interface Windows { current: Range; previous: Range; days: Range; offsetMinutes: number }

export function overviewWindows(query: OverviewQuery, now: number, offsetMinutes = RIYADH_OFFSET_MINUTES): Windows {
  const offset = offsetMinutes * 60_000
  const { current, previous } = periods(query, now, offsetMinutes)
  // Short periods are drawn over the last 14 days.
  const wanted = current.to - current.from < 14 * DAY ? { from: startOfDay(now, offset) - 13 * DAY, to: now + 1 } : current
  // The last day is counted whole.
  return { current, previous, days: { from: wanted.from, to: startOfDay(wanted.to - 1, offset) + DAY }, offsetMinutes }
}

/** Numbers about one period: `created` and what follows it by creation, `completed` and after by completion. */
export interface PeriodTally {
  created: number; cancelled: number; closed: number; succeeded: number
  responseMs: number; responses: number; offers: number; users: number; conversations: number
  completed: number; completionMs: number; completions: number
}
export interface RequestTally {
  /** Over all records, whatever their age. */
  total: number; open: number; stuck: number
  /** Records lacking a field some figure needs. `answered` counts those that do have a first response time. */
  undated: number; anonymous: number; unfinished: number; offerless: number; answered: number
  current: PeriodTally; previous: PeriodTally
  /** Start of a chart day and the requests created in it; days with none are left out. */
  days: [number, number][]
  mix: Partial<Record<RequestStatus, number>>
}
export interface UserTally { total: number; undated: number; current: number; previous: number }

type Counted = SourceRows['requests']

/** Counts records one at a time, so that a source can count without ever holding them all. */
export function requestCounter(windows: Windows) {
  const offset = windows.offsetMinutes * 60_000
  const facts = { total: 0, open: 0, stuck: 0, undated: 0, anonymous: 0, unfinished: 0, offerless: 0, answered: 0 }
  const half = () => ({
    created: 0, cancelled: 0, closed: 0, succeeded: 0, responseMs: 0, responses: 0, offers: 0,
    completed: 0, completionMs: 0, completions: 0, people: new Set<string | undefined>(), talks: new Set<string>(),
  })
  const periodsOf = [[windows.current, half()], [windows.previous, half()]] as const
  const days = new Map<number, number>()
  const mix: RequestTally['mix'] = {}
  return {
    /** What is true of the record whatever its age. */
    facts(row: Counted) {
      facts.total++
      if (!TERMINAL.includes(row.status)) facts.open++
      if (ATTENTION.includes(row.status)) facts.stuck++
      if (!has(row.createdAt)) facts.undated++
      if (!has(row.userId)) facts.anonymous++
      if (row.status === 'completed' && !has(row.completedAt)) facts.unfinished++
      if (!has(row.offersCount)) facts.offerless++
      if (has(row.firstResponseMs)) facts.answered++
    },
    created(row: Counted) {
      const at = row.createdAt
      if (!has(at)) return
      if (inside(at, windows.current)) mix[row.status] = (mix[row.status] ?? 0) + 1
      if (inside(at, windows.days)) {
        const day = windows.days.from + Math.floor((at - windows.days.from) / DAY) * DAY
        days.set(day, (days.get(day) ?? 0) + 1)
      }
      for (const [range, part] of periodsOf) {
        if (!inside(at, range)) continue
        part.created++
        if (row.status === 'cancelled') part.cancelled++
        if (TERMINAL.includes(row.status) || row.status === 'stuck') part.closed++
        if (row.status === 'completed') part.succeeded++
        if (has(row.firstResponseMs)) { part.responseMs += row.firstResponseMs; part.responses++ }
        part.offers += row.offersCount ?? 0
        part.people.add(row.userId)
        part.talks.add(`${row.userId}:${startOfDay(at, offset)}`)
      }
    },
    completed(row: Counted) {
      for (const [range, part] of periodsOf) {
        if (!inside(row.completedAt, range)) continue
        part.completed++
        if (has(row.createdAt)) { part.completionMs += row.completedAt! - row.createdAt; part.completions++ }
      }
    },
    /** `known` replaces what was counted about all records, when the source keeps those numbers itself. */
    tally(known?: Partial<typeof facts>): RequestTally {
      const [current, previous] = periodsOf.map(([, { people, talks, ...numbers }]) => ({ ...numbers, users: people.size, conversations: talks.size }))
      return { ...facts, ...known, current: current!, previous: previous!, days: [...days].sort((a, b) => a[0] - b[0]), mix }
    },
  }
}

export function userCounter(windows: Windows) {
  const tally: UserTally = { total: 0, undated: 0, current: 0, previous: 0 }
  return {
    facts(row: SourceRows['users']) {
      tally.total++
      if (!has(row.createdAt)) tally.undated++
    },
    created(row: SourceRows['users']) {
      if (inside(row.createdAt, windows.current)) tally.current++
      if (inside(row.createdAt, windows.previous)) tally.previous++
    },
    tally: (known?: Partial<UserTally>): UserTally => ({ ...tally, ...known }),
  }
}

/** Both kinds of source, as numbers. */
function tallied<R, T extends { total: number }>(source: SourceState<R> | TallyState<T>, count: (rows: readonly R[]) => T): TallyState<T> {
  if (source.state !== 'ok' || 'tally' in source) return source
  const { rows, ...read } = source
  return { ...read, tally: count(rows) }
}

type Sized = (Read & { size: number }) | Unread
function gap(source: Sized, from = Infinity): Gap | undefined {
  if (source.state !== 'ok') return source.state
  if (source.partial) return 'partial'
  if (source.since > from) return 'uncovered'
  return source.size ? undefined : 'empty'
}
const sized = <T,>(source: SourceState<T>): Sized => (source.state === 'ok' ? { ...source, size: source.rows.length } : source)
const sizedTally = (source: TallyState<{ total: number }>): Sized => (source.state === 'ok' ? { ...source, size: source.tally.total } : source)
const rowsOf = <T,>(source: SourceState<T>): readonly T[] => (source.state === 'ok' ? source.rows : [])
/** Why the records cannot give a figure that needs these fields. A count over records lacking one would be short. */
const lacking = <T,>(numbers: T | undefined, needs: readonly ((n: T) => boolean)[]): Gap | undefined =>
  needs.every((provided) => provided(numbers!)) ? undefined : 'not_provided'
/** Every record has it. */
const each = <T,>(key: keyof T) => (rows: readonly T[]) => rows.every((row) => has(row[key]))

export function buildOverview(
  input: OverviewInput, query: OverviewQuery, now: number, links: Overview['links'], offsetMinutes = RIYADH_OFFSET_MINUTES,
): Overview {
  const offset = offsetMinutes * 60_000
  const windows = overviewWindows(query, now, offsetMinutes)
  const { current, previous } = windows
  const today = startOfDay(now, offset)
  const partners = rowsOf(input.partners)
  const requests = tallied<SourceRows['requests'], RequestTally>(input.requests, (rows) => {
    const counter = requestCounter(windows)
    for (const row of rows) { counter.facts(row); counter.created(row); counter.completed(row) }
    return counter.tally()
  })
  const users = tallied<SourceRows['users'], UserTally>(input.users, (rows) => {
    const counter = userCounter(windows)
    for (const row of rows) { counter.facts(row); counter.created(row) }
    return counter.tally()
  })
  const all = requests.state === 'ok' ? requests.tally : undefined

  const dated = (t: RequestTally) => !t.undated
  const byUser = (t: RequestTally) => !t.anonymous
  // A completion time is missing only if something was completed without one.
  const finished = (t: RequestTally) => !t.unfinished

  /** A figure for the present moment: no period, so nothing to compare with. */
  const nowFigure = (source: Sized, value: number, missing?: Gap): Figure => {
    const why = gap(source) ?? missing
    return why ? { state: why } : { state: 'ok', value, previous: null }
  }
  const figure = (source: Sized, count: (range: Range) => number | null, missing: () => Gap | undefined, range = current, before: Range | null = previous): Figure => {
    const why = gap(source, range.from) ?? missing()
    if (why) return { state: why }
    return { state: 'ok', value: count(range), previous: before && !gap(source, before.from) ? count(before) : null }
  }
  const half = (range: Range) => (range === current ? all!.current : all!.previous)
  const ofRequests = (count: (part: PeriodTally) => number | null, ...needs: ((t: RequestTally) => boolean)[]) =>
    figure(sizedTally(requests), (range) => count(half(range)), () => lacking(all, needs))
  const cost = (r: Range) => sum(rowsOf(input.costs).filter((c) => inside(c.at, r)).map((c) => c.amountUsd))
  const rated = (r: Range) => mean(rowsOf(input.ratings).filter((c) => c.userRating && inside(c.at, r)).map((c) => c.userRating!))
  const none = () => undefined

  const figures: Overview['figures'] = {
    open: nowFigure(sizedTally(requests), all?.open ?? 0),
    stuck: nowFigure(sizedTally(requests), all?.stuck ?? 0),
    partners: nowFigure(sized(input.partners), partners.length),
    availablePartners: nowFigure(sized(input.partners), partners.filter((p) => p.available && p.status === 'verified').length,
      each<SourceRows['partners']>('available')(partners) && each<SourceRows['partners']>('status')(partners) ? undefined : 'not_provided'),
    requests: ofRequests((p) => p.created, dated),
    completed: ofRequests((p) => p.completed, finished),
    cancelled: ofRequests((p) => p.cancelled, dated),
    successRate: ofRequests((p) => per(p.succeeded, p.closed), dated),
    responseMs: ofRequests((p) => per(p.responseMs, p.responses), dated, (t) => t.answered > 0),
    completionMs: ofRequests((p) => per(p.completionMs, p.completions), dated, finished),
    offers: ofRequests((p) => p.offers, dated, (t) => !t.offerless),
    activeUsers: ofRequests((p) => p.users, dated, byUser),
    conversations: ofRequests((p) => p.conversations, dated, byUser),
    newUsers: figure(sizedTally(users), (r) => (users.state !== 'ok' ? 0 : r === current ? users.tally.current : users.tally.previous),
      () => (users.state === 'ok' && users.tally.undated ? 'not_provided' : undefined)),
    satisfaction: figure(sized(input.ratings), rated, none),
    costToday: figure(sized(input.costs), cost, none, { from: today, to: now + 1 }, null),
    costMonth: figure(sized(input.costs), cost, none, { from: today - 29 * DAY, to: now + 1 }, null),
    cost: figure(sized(input.costs), cost, none),
  }

  return {
    period: current,
    previous,
    figures,
    daily: daily(requests, windows),
    statusMix: statusMix(requests, current),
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

/** Days before the source starts are left out, not drawn as empty. */
function daily(source: TallyState<RequestTally>, { days: wanted, offsetMinutes }: Windows): Overview['daily'] {
  if (source.state !== 'ok' || source.partial || !source.tally.total) return { state: gap(sizedTally(source))! }
  if (source.tally.undated) return { state: 'not_provided' }
  const offset = offsetMinutes * 60_000
  // The first day the source holds from its very beginning.
  const covered = startOfDay(source.since + DAY - 1, offset)
  const counts = new Map(source.tally.days)
  const days: { day: string; from: number; to: number; count: number }[] = []
  for (let from = Math.max(wanted.from, source.since > wanted.from ? covered : wanted.from); from < wanted.to; from += DAY)
    days.push({ day: dayName(from, offset), from, to: from + DAY, count: counts.get(from) ?? 0 })
  return days.length ? { state: 'ok', days } : { state: 'uncovered' }
}

function statusMix(source: TallyState<RequestTally>, period: Range): Overview['statusMix'] {
  const missing = gap(sizedTally(source), period.from) ?? (source.state === 'ok' && source.tally.undated ? 'not_provided' : undefined)
  if (missing || source.state !== 'ok') return { state: missing! }
  const { mix } = source.tally
  return { state: 'ok', counts: REQUEST_STATUSES.flatMap((status) => (mix[status] ? [{ status, count: mix[status] }] : [])) }
}

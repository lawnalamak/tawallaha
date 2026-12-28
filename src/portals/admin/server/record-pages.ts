/**
 * The index's lists and counters, and the reading of one page from them.
 *
 * Every live record stands in ordered lists, by keys that hold a time and an id:
 *   o/<resource>/…  all of them, by creation        s/<status>/…  requests in one status
 *   p/<person>/…    one person's requests           a/…           requests needing action, by how long they waited
 *   d/…             requests by completion
 * A deleted record stands in none, so no reading ever walks through what was deleted. The counters in
 * `tally/<resource>` change with every record, so totals need no reading of records at all.
 */
import {
  ATTENTION, CURSOR, matchesLanguage, MAX_PAGE, REQUEST_STATUSES,
  type IndexResource, type PageAsk, type RequestStatus, type SourcePage,
} from '../../../../shared/contracts/admin/index.js'
import type { IndexTx } from './record-index.js'

export type Summary = Record<string, unknown> & { id: string }
/** A record as stored. Without `row` it is the memory of a deletion. */
export interface Stored { version: number; row?: Summary }
export interface Tally {
  total: number
  status: Record<string, number>
  /** How many records have each field. */
  given: Record<string, number>
  /** Completed requests with no completion time. */
  unfinished: number
  /** Requests that name a person who has since been deleted. */
  hidden: number
}

/** Keys read at a time. */
const CHUNK = 128
/** Records one page may look at before it stops and says where to go on. */
const SCAN = 2_000
/** A request that does not say since when it waits goes last in the queue. */
const UNKNOWN_WAIT = 9_999_999_999_999

export type ByTime = 'createdAt' | 'completedAt' | 'attentionSince'
export const stamp = (time: number) => String(time).padStart(13, '0')
const position = (row: Summary, by: ByTime = 'createdAt') =>
  `${stamp((row[by] as number | undefined) ?? (by === 'attentionSince' ? UNKNOWN_WAIT : 0))}:${row.id}`
const idAt = (at: string) => at.slice(14)

/** The lists a record stands in. */
function places(resource: IndexResource, row: Summary): string[] {
  const at = position(row)
  if (resource === 'users') return [`o/users/${at}`]
  return [
    `o/requests/${at}`,
    `s/${row.status as string}/${at}`,
    ...(row.userId ? [`p/${row.userId as string}/${at}`] : []),
    ...(ATTENTION.includes(row.status as RequestStatus) ? [`a/${position(row, 'attentionSince')}`] : []),
    ...(row.completedAt === undefined ? [] : [`d/${position(row, 'completedAt')}`]),
  ]
}

export const emptyTally = (): Tally => ({ total: 0, status: {}, given: {}, unfinished: 0, hidden: 0 })
export const tallyOf = async (tx: IndexTx, resource: IndexResource) => (await tx.get<Tally>(`tally/${resource}`)) ?? emptyTally()

const add = (counts: Record<string, number>, key: string, by: number) => {
  const next = (counts[key] ?? 0) + by
  if (next) counts[key] = next
  else delete counts[key]
}

/** Whether this is a person who was deleted and has not returned. */
export async function deletedPerson(tx: IndexTx, id: unknown, seen?: Map<string, boolean>): Promise<boolean> {
  if (typeof id !== 'string') return false
  let deleted = seen?.get(id)
  if (deleted === undefined) {
    const stored = await tx.get<Stored>(`users/${id}`)
    deleted = !!stored && !stored.row
    seen?.set(id, deleted)
  }
  return deleted
}

/** Moves a record from the lists and counters of what it was to those of what it is. */
export async function reindex(tx: IndexTx, resource: IndexResource, before: Summary | undefined, after: Summary | undefined) {
  const old = new Set(before ? places(resource, before) : [])
  const next = new Set(after ? places(resource, after) : [])
  for (const key of old) if (!next.has(key)) await tx.delete(key)
  for (const key of next) if (!old.has(key)) await tx.put(key, 1)
  const tally = await tallyOf(tx, resource)
  for (const [row, by] of [[before, -1], [after, 1]] as const) {
    if (!row) continue
    tally.total += by
    for (const key of Object.keys(row)) add(tally.given, key, by)
    if (typeof row.status === 'string') add(tally.status, row.status, by)
    if (resource !== 'requests') continue
    if (row.status === 'completed' && row.completedAt === undefined) tally.unfinished += by
    if (await deletedPerson(tx, row.userId)) tally.hidden += by
  }
  await tx.put(`tally/${resource}`, tally)
}

/** A person was deleted or has returned: their requests stop or start naming them. */
export async function personChanged(tx: IndexTx, id: string, wasDeleted: boolean, isDeleted: boolean) {
  if (wasDeleted === isDeleted) return
  let theirs = 0
  for await (const _ of stream(tx, `p/${id}/`, '', undefined, false)) theirs++
  if (!theirs) return
  const tally = await tallyOf(tx, 'requests')
  tally.hidden += isDeleted ? theirs : -theirs
  await tx.put('tally/requests', tally)
}

/** The positions of one list between two bounds (`lower` included, `upper` not), a chunk at a time. */
async function* stream(tx: IndexTx, prefix: string, lower: string, upper: string | undefined, reverse: boolean): AsyncGenerator<string> {
  for (;;) {
    if (upper !== undefined && upper <= lower) return
    const chunk = await tx.list({
      prefix, start: prefix + lower, ...(upper !== undefined && { end: prefix + upper }), reverse, limit: CHUNK,
    })
    let last = ''
    for (const key of chunk.keys()) yield (last = key.slice(prefix.length))
    if (chunk.size < CHUNK) return
    if (reverse) upper = last
    else lower = `${last}\0`
  }
}

/** Several lists as one, in the same order. */
export async function* positions(tx: IndexTx, prefixes: readonly string[], lower: string, upper: string | undefined, reverse: boolean) {
  const streams = prefixes.map((prefix) => stream(tx, prefix, lower, upper, reverse))
  const heads: IteratorResult<string, void>[] = []
  for (const each of streams) heads.push(await each.next())
  for (;;) {
    let best = -1
    heads.forEach((head, i) => {
      if (!head.done && (best < 0 || (reverse ? head.value > (heads[best]!.value as string) : head.value < (heads[best]!.value as string)))) best = i
    })
    if (best < 0) return
    yield heads[best]!.value as string
    heads[best] = await streams[best]!.next()
  }
}

/** The record at a place, as it may be shown: a deleted person is not named. */
export async function recordAt(tx: IndexTx, resource: IndexResource, id: string, seen: Map<string, boolean>): Promise<Summary | undefined> {
  const stored = await tx.get<Stored>(`${resource}/${id}`)
  if (!stored?.row) return
  const { userId, ...rest } = stored.row
  if (userId === undefined) return stored.row
  return (await deletedPerson(tx, userId, seen)) ? (rest as Summary) : stored.row
}

const SEARCH: Record<IndexResource, readonly string[]> = {
  requests: ['id', 'city', 'category'], users: ['id', 'city', 'language', 'country'],
}
const ID: Record<IndexResource, RegExp> = { requests: /^rq_[a-p]{24}$/, users: /^us_[a-p]{24}$/ }
const PERSON = /^us_[a-p]{24}$/

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The question if it is exactly one of the contract's, or nothing. */
export function question(body: unknown): PageAsk | undefined {
  if (!isObject(body)) return
  const { filters, q, from, to, timeField, order, dir, limit, cursor, ...rest } = body
  const optional = (value: unknown, check: (v: unknown) => boolean) => value === undefined || check(value)
  if (
    Object.keys(rest).length || !isObject(filters) || !Object.values(filters).every((v) => typeof v === 'string' && v.length <= 400) ||
    !optional(q, (v) => typeof v === 'string' && v.length <= 100) || ![from, to].every((v) => optional(v, Number.isFinite)) ||
    !optional(timeField, (v) => v === 'createdAt' || v === 'completedAt') || (order !== 'created' && order !== 'attention') ||
    (dir !== 'asc' && dir !== 'desc') || !(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= MAX_PAGE) ||
    !optional(cursor, (v) => typeof v === 'string' && CURSOR.test(v))
  ) return
  return body as unknown as PageAsk
}

const known = (values: string) => [...new Set(values.split(','))].filter((v): v is RequestStatus => (REQUEST_STATUSES as readonly string[]).includes(v))

/** The statuses asked for; in the queue, only those that wait for action. Undefined when none was chosen. */
function statuses(ask: PageAsk): RequestStatus[] | undefined {
  const chosen = ask.filters.status ? known(ask.filters.status) : undefined
  if (ask.order !== 'attention') return chosen
  return chosen ? chosen.filter((s) => ATTENTION.includes(s)) : [...ATTENTION]
}

/** Which lists answer the question, and by which time they are ordered. */
function route(resource: IndexResource, ask: PageAsk): { prefixes: string[]; by: ByTime } {
  if (resource === 'users') return { prefixes: ['o/users/'], by: 'createdAt' }
  if (ask.order === 'attention') return { prefixes: ['a/'], by: 'attentionSince' }
  const { userId, status } = ask.filters
  if (userId) return { prefixes: [...new Set(userId.split(','))].filter((id) => PERSON.test(id)).map((id) => `p/${id}/`), by: 'createdAt' }
  if (ask.timeField === 'completedAt' && (ask.from !== undefined || ask.to !== undefined)) return { prefixes: ['d/'], by: 'completedAt' }
  if (status) return { prefixes: statuses(ask)!.map((s) => `s/${s}/`), by: 'createdAt' }
  return { prefixes: ['o/requests/'], by: 'createdAt' }
}

function matcher(resource: IndexResource, ask: PageAsk) {
  const filters = Object.entries(ask.filters).filter(([, v]) => v !== '').map(([k, v]) => [k, new Set(v.split(','))] as const)
  const needle = ask.q?.trim().toLowerCase()
  const field = ask.timeField ?? 'createdAt'
  return (row: Summary) => {
    if (ask.from !== undefined || ask.to !== undefined) {
      const at = row[field]
      if (typeof at !== 'number' || (ask.from !== undefined && at < ask.from) || (ask.to !== undefined && at >= ask.to)) return false
    }
    for (const [key, values] of filters) {
      const offers = row.offersCount
      const value = key === 'hasOffers' ? (typeof offers === 'number' ? (offers > 0 ? 'yes' : 'no') : '') : String(row[key] ?? '')
      if (key === 'language' ? ![...values].some((wanted) => matchesLanguage(value, wanted)) : !values.has(value)) return false
    }
    return !needle || SEARCH[resource].some((key) => String(row[key] ?? '').toLowerCase().includes(needle))
  }
}

/** The total where the counters hold it: everything, or a choice of statuses. */
function counted(tally: Tally, resource: IndexResource, ask: PageAsk): number | undefined {
  if (ask.q?.trim() || ask.from !== undefined || ask.to !== undefined) return
  const others = Object.entries(ask.filters).some(([key, value]) => value !== '' && key !== 'status')
  if (others) return
  const chosen = resource === 'users' ? (ask.filters.status ? [...new Set(ask.filters.status.split(','))] : undefined) : statuses(ask)
  return chosen ? chosen.reduce((sum, s) => sum + (tally.status[s] ?? 0), 0) : tally.total
}

type Found = { row: Summary; at: string }

/** The rows of one page and the way to its neighbours. */
async function walk(tx: IndexTx, resource: IndexResource, ask: PageAsk): Promise<{ rows: Summary[]; next?: string; prev?: string }> {
  const match = matcher(resource, ask)
  const seen = new Map<string, boolean>()
  if (ask.filters.id) {
    const row = ID[resource].test(ask.filters.id) ? await recordAt(tx, resource, ask.filters.id, seen) : undefined
    return { rows: row && match(row) ? [row] : [] }
  }
  const { prefixes, by } = route(resource, ask)
  const forward = !ask.cursor || ask.cursor.startsWith('a.')
  const from = ask.cursor?.slice(2)
  const reverse = (ask.dir === 'desc') === forward
  let lower = ''
  let upper: string | undefined
  if (by === (ask.timeField ?? 'createdAt')) {
    const bound = (time: number) => stamp(Math.min(Math.max(Math.ceil(time), 0), UNKNOWN_WAIT))
    if (ask.from !== undefined) lower = bound(ask.from)
    if (ask.to !== undefined) upper = bound(ask.to)
  }
  if (from) {
    if (reverse) upper = upper === undefined || from < upper ? from : upper
    else if (`${from}\0` > lower) lower = `${from}\0`
  }

  const found: Found[] = []
  let looked = 0
  let stoppedAt: string | undefined
  for await (const at of positions(tx, prefixes, lower, upper, reverse)) {
    const row = await recordAt(tx, resource, idAt(at), seen)
    if (row && match(row)) found.push({ row, at })
    if (found.length > ask.limit) break
    if (++looked >= SCAN) {
      stoppedAt = at
      break
    }
  }
  const more = found.length > ask.limit
  if (more) found.pop()
  // Where the walk left off, if it did not reach the end of the list.
  const edge = more ? found.at(-1)!.at : stoppedAt
  if (!forward) {
    // Fewer than a page before the cursor: that is the start, so show the first page whole.
    if (edge === undefined && found.length < ask.limit) return walk(tx, resource, { ...ask, cursor: undefined })
    found.reverse()
  }
  const rows = found.map((f) => f.row)
  if (forward) return { rows, ...(edge && { next: `a.${edge}` }), ...(from && { prev: `b.${found[0]?.at ?? from}` }) }
  return { rows, next: `a.${found.at(-1)?.at ?? from}`, ...(edge && { prev: `b.${edge}` }) }
}

export async function page(
  tx: IndexTx, resource: IndexResource, ask: PageAsk, source: Pick<SourcePage<Summary>, 'asOf' | 'since' | 'partial' | 'stopped'>,
): Promise<SourcePage<Summary>> {
  const tally = await tallyOf(tx, resource)
  const { rows, next, prev } = await walk(tx, resource, ask)
  const total = ask.filters.id ? rows.length : (counted(tally, resource, ask) ?? (!ask.cursor && !next ? rows.length : undefined))
  const dated = [
    ...((tally.given.createdAt ?? 0) === tally.total ? ['createdAt'] : []),
    ...(resource === 'requests' && !tally.unfinished ? ['completedAt'] : []),
  ]
  const fields = Object.keys(tally.given).filter((field) => field !== 'userId' || tally.given.userId! > tally.hidden)
  return {
    rows, ...source, next, prev, total, fields, dated,
    ...(resource === 'requests' && !source.partial && { counts: tally.status }),
  }
}

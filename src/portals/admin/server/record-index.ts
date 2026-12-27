/**
 * The summary index behind `AdminRead` for requests and people: what a producer's events have said, and no more.
 * The contract is shared/contracts/admin/events.ts and docs/portals/admin/EVENTS.md.
 *
 * Events may arrive late, twice or out of order. Each carries a whole summary and a version, so the newest wins
 * and older ones change nothing. A deletion is remembered for good, so nothing late brings a record back.
 *
 * Unlike records.ts, which drops what it does not know, this refuses it: what is not accepted is never stored.
 */
import {
  COVERAGE_LASTS_MS, MAX_EVENTS, REQUEST_STATUSES, type EventOutcome, type IndexResource,
} from '../../../../shared/contracts/admin/index.js'

/** The part of Durable Object storage used here. `transaction` is all or nothing. */
export interface IndexStorage {
  transaction<R>(run: (tx: IndexTx) => Promise<R>): Promise<R>
}
export interface IndexTx {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  list<T>(options: { prefix: string }): Promise<Map<string, T>>
}

/** A clock a little ahead is normal. Much further, and one bad version would outrank every later event. */
const CLOCK_SKEW_MS = 5 * 60_000
/** 2020: anything lower is not a time in milliseconds. */
const EARLIEST = Date.UTC(2020, 0, 1)
const MAX_BODY = 64 * 1024
/** More rows than this would outgrow what the console accepts in one answer (binding.ts), and fail whole. */
export const MAX_ROWS = 5_000

type Check = (value: unknown, now: number) => boolean
const count = (max: number): Check => (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
const oneOf = (...values: readonly string[]): Check => (v) => typeof v === 'string' && values.includes(v)
const match = (pattern: RegExp): Check => (v) => typeof v === 'string' && pattern.test(v)
const time: Check = (v, now) => count(now + CLOCK_SKEW_MS)(v, now) && (v as number) >= EARLIEST

/** A place or a kind of service: a few words, with no digit to carry a number in. */
const label = match(/^\p{L}[\p{L}\p{M} '’-]{0,39}$/u)
/** Derived ids only, in letters: no phone number, chat name or token has this shape. */
const requestId = match(/^rq_[a-p]{24}$/)
const userId = match(/^us_[a-p]{24}$/)
const language = match(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/)

const RESOURCES = {
  requests: {
    prefix: 'requests/', id: requestId,
    fields: {
      id: requestId, status: oneOf(...REQUEST_STATUSES), userId, createdAt: time, updatedAt: time, completedAt: time,
      category: label, city: label, language, priority: oneOf('critical', 'high', 'normal', 'low'),
      firstResponseMs: count(31 * 86_400_000), offersCount: count(10_000), retries: count(1_000), attentionSince: time,
    } as Record<string, Check>,
    needed: ['id', 'status'],
  },
  users: {
    prefix: 'users/', id: userId,
    fields: {
      id: userId, language, country: label, city: label, createdAt: time, lastActiveAt: time,
      status: oneOf('active', 'blocked', 'deletion_requested'), requests: count(1_000_000),
    } as Record<string, Check>,
    needed: ['id'],
  },
} as const

type Summary = Record<string, unknown> & { id: string }
/** A record as stored. Without `row` it is the memory of a deletion. */
interface Stored { version: number; row?: Summary }
interface Coverage { version: number; complete: boolean; since: number }
type Change =
  | { type: 'upsert'; resource: IndexResource; version: number; row: Summary }
  | { type: 'delete'; resource: IndexResource; version: number; id: string }
  | { type: 'coverage'; resource: IndexResource; version: number; complete: boolean; since: number }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const only = (value: object, ...keys: string[]) => Object.keys(value).every((key) => keys.includes(key))

/** The record with its fields in the contract's order, so that equal content compares equal. */
function summary(record: unknown, resource: IndexResource, now: number): Summary | undefined {
  const { fields, needed } = RESOURCES[resource]
  if (!isObject(record) || !only(record, ...Object.keys(fields)) || !needed.every((key) => key in record)) return
  const out: Record<string, unknown> = {}
  for (const [key, check] of Object.entries(fields)) {
    if (!(key in record)) continue
    if (!check(record[key], now)) return
    out[key] = record[key]
  }
  return out as Summary
}

/** The event if it is exactly one of the contract's, or nothing. */
function change(event: unknown, now: number): Change | undefined {
  if (!isObject(event) || (event.resource !== 'requests' && event.resource !== 'users') || !time(event.version, now)) return
  const resource = event.resource
  const version = event.version as number
  if (event.type === 'upsert' && only(event, 'type', 'resource', 'version', 'record')) {
    const row = summary(event.record, resource, now)
    return row && { type: 'upsert', resource, version, row }
  }
  if (event.type === 'delete' && only(event, 'type', 'resource', 'version', 'id') && RESOURCES[resource].id(event.id, now))
    return { type: 'delete', resource, version, id: event.id as string }
  const { complete, since } = event
  if (event.type === 'coverage' && only(event, 'type', 'resource', 'version', 'complete', 'since') &&
    typeof complete === 'boolean' && typeof since === 'number' && Number.isInteger(since) && since >= 0 && since <= version)
    return { type: 'coverage', resource, version, complete, since }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

async function apply(tx: IndexTx, next: Change): Promise<EventOutcome> {
  if (next.type === 'coverage') {
    const key = `coverage/${next.resource}`
    const held = await tx.get<Coverage>(key)
    const claim: Coverage = { version: next.version, complete: next.complete, since: next.since }
    if (held && next.version < held.version) return 'stale'
    if (held && next.version === held.version) return same(held, claim) ? 'duplicate' : 'conflict'
    await tx.put(key, claim)
    return 'applied'
  }
  const id = next.type === 'upsert' ? next.row.id : next.id
  const key = RESOURCES[next.resource].prefix + id
  const held = await tx.get<Stored>(key)
  // A request id is one request's alone, so its deletion is final. A person may come back after theirs.
  const final = next.resource === 'requests'
  if (next.type === 'delete') {
    if (held && !held.row && next.version <= held.version) return 'duplicate'
    if (held && !final && next.version < held.version) return 'stale'
    await tx.put<Stored>(key, { version: Math.max(next.version, held?.version ?? 0) })
    return held && !held.row ? 'duplicate' : 'applied'
  }
  if (held && !held.row && (final || next.version <= held.version)) return 'gone'
  if (held && next.version < held.version) return 'stale'
  if (held && next.version === held.version) return same(held.row, next.row) ? 'duplicate' : 'conflict'
  await tx.put<Stored>(key, { version: next.version, row: next.row })
  return 'applied'
}

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** The batch, or nothing when it cannot be read as one. */
async function batch(request: Request): Promise<unknown[] | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      return
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  chunks.reduce((at, chunk) => (all.set(chunk, at), at + chunk.byteLength), 0)
  try {
    const events = (JSON.parse(new TextDecoder().decode(all)) as { events?: unknown }).events
    if (Array.isArray(events) && events.length && events.length <= MAX_EVENTS) return events
  } catch {
    return
  }
}

async function listing(tx: IndexTx, resource: IndexResource, now: number): Promise<Response> {
  const heard = await tx.get<number>(`heard/${resource}`)
  // No producer yet: an empty list here would read as "none", so it is "not connected".
  if (heard === undefined) return reply(501, {})
  const live = async (of: IndexResource) => [...(await tx.list<Stored>({ prefix: RESOURCES[of].prefix })).values()]
  let rows = (await live(resource)).flatMap((stored) => (stored.row ? [stored.row] : []))
  if (resource === 'requests') {
    const deleted = new Set([...(await tx.list<Stored>({ prefix: RESOURCES.users.prefix }))]
      .filter(([, stored]) => !stored.row).map(([key]) => key.slice(RESOURCES.users.prefix.length)))
    rows = rows.map(({ userId: person, ...row }) => (person && !deleted.has(person as string) ? { ...row, userId: person } : row) as Summary)
  }
  const cut = rows.length > MAX_ROWS
  if (cut) rows = rows.sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0)).slice(0, MAX_ROWS)
  const claim = await tx.get<Coverage>(`coverage/${resource}`)
  const complete = !cut && claim?.complete === true && now - claim.version <= COVERAGE_LASTS_MS
  return reply(200, { rows, asOf: heard, ...(complete ? { since: claim.since } : { since: heard, partial: true }) })
}

export function recordIndex(storage: IndexStorage, now: () => number = Date.now) {
  return {
    /** The producer's door. */
    async events(request: Request): Promise<Response> {
      if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/events') return reply(404, {})
      try {
        const events = await batch(request)
        if (!events) return reply(400, {})
        const results = await storage.transaction(async (tx) => {
          const outcomes: EventOutcome[] = []
          for (const event of events) {
            const next = change(event, now())
            if (!next) {
              outcomes.push('rejected')
              continue
            }
            outcomes.push(await apply(tx, next))
            const heard = `heard/${next.resource}`
            await tx.put(heard, Math.max(next.version, (await tx.get<number>(heard)) ?? 0))
          }
          return outcomes
        })
        return reply(200, { results })
      } catch {
        return reply(503, {})
      }
    },
    /** The console's door. */
    async read(request: Request): Promise<Response> {
      const resource = new URL(request.url).pathname.replace(/^\/v1\//, '')
      if (request.method !== 'GET' || (resource !== 'requests' && resource !== 'users')) return reply(404, {})
      try {
        return await storage.transaction((tx) => listing(tx, resource, now()))
      } catch {
        return reply(503, {})
      }
    },
  }
}

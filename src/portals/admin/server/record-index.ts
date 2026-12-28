/**
 * The summary index behind `AdminRead` for requests and people: what a producer's events have said, and no more.
 * The contract is shared/contracts/admin/events.ts and docs/portals/admin/EVENTS.md.
 *
 * Events may arrive late, twice or out of order. Each carries a whole summary and a version, so the newest wins
 * and older ones change nothing. A deletion is remembered for good, so nothing late brings a record back.
 * A record is read a page at a time (record-pages.ts); no reading loads them all.
 *
 * Unlike records.ts, which drops what it does not know, this refuses it: what is not accepted is never stored.
 *
 * It holds one source's records. The first batch pins that source's identity, and a batch from another is refused
 * whole (409, so that its producer keeps it): another source names the same people and requests otherwise, so its
 * records would be counted twice or written over these. Nothing held is removed.
 *
 * Where the records held are a wrong source's, the reader's settings may open a second index beside the first
 * (`indexNamed`). The first stays as it was: nothing is copied between them and nothing switches by itself.
 */
import {
  COVERAGE_LASTS_MS, DOOR_SOURCE, MAX_EVENTS, PRODUCER_SOURCE, REQUEST_STATUSES, type EventOutcome, type IndexResource, type Stopped,
} from '../../../../shared/contracts/admin/index.js'
import { figures, windowsAsked } from './record-figures.js'
import { page, personChanged, question, reindex, type Stored, type Summary } from './record-pages.js'

/** The part of Durable Object storage used here. `transaction` is all or nothing. */
export interface IndexStorage {
  transaction<R>(run: (tx: IndexTx) => Promise<R>): Promise<R>
}
export interface IndexTx {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<boolean>
  /** In key order (backwards when `reverse`), from `start` (included) to `end` (not). */
  list<T>(options: { prefix: string; start?: string; end?: string; reverse?: boolean; limit?: number }): Promise<Map<string, T>>
}

/** A clock a little ahead is normal. Much further, and one bad version would outrank every later event. */
const CLOCK_SKEW_MS = 5 * 60_000
/** 2020: anything lower is not a time in milliseconds. */
const EARLIEST = Date.UTC(2020, 0, 1)
const MAX_BODY = 64 * 1024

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

/** `received`: this index's own time of taking it, to tell a promise made after a refusal from one made before. */
interface Coverage { version: number; complete: boolean; since: number; received: number }
/** Whose records are held: the binding's declared identity, and the producer's own name for itself if it gives one. */
interface Identity { door: string; producer?: string }
type Change =
  | { type: 'upsert'; resource: IndexResource; version: number; row: Summary }
  | { type: 'delete'; resource: IndexResource; version: number; id: string }
  | { type: 'coverage'; resource: IndexResource; version: number; complete: boolean; since: number }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const only = (value: object, ...keys: string[]) => Object.keys(value).every((key) => keys.includes(key))

/** Fields in the contract's order, so that equal content compares equal. */
const ordered = (record: Record<string, unknown>, resource: IndexResource) =>
  Object.fromEntries(Object.keys(RESOURCES[resource].fields).filter((key) => key in record).map((key) => [key, record[key]])) as Summary

/** The record, if every field it has is one of the contract's and reads as it should. */
function summary(record: unknown, resource: IndexResource, now: number): Summary | undefined {
  const { fields, needed } = RESOURCES[resource]
  if (!isObject(record) || !only(record, ...Object.keys(fields)) || !needed.every((key) => key in record)) return
  if (!Object.entries(fields).every(([key, check]) => !(key in record) || check(record[key], now))) return
  return ordered(record, resource)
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

async function apply(tx: IndexTx, next: Change, now: number): Promise<EventOutcome> {
  if (next.type === 'coverage') {
    const key = `coverage/${next.resource}`
    const held = await tx.get<Coverage>(key)
    if (held && next.version < held.version) return 'stale'
    // A promise repeated word for word is no new promise.
    if (held && next.version === held.version) return held.complete === next.complete && held.since === next.since ? 'duplicate' : 'conflict'
    await tx.put<Coverage>(key, { version: next.version, complete: next.complete, since: next.since, received: now })
    return 'applied'
  }
  const { resource } = next
  const id = next.type === 'upsert' ? next.row.id : next.id
  const key = RESOURCES[resource].prefix + id
  const held = await tx.get<Stored>(key)
  const deleted = !!held && !held.row
  // A request id is one request's alone, so its deletion is final. A person may come back after theirs.
  const final = resource === 'requests'
  if (next.type === 'delete') {
    if (deleted && next.version <= held.version) return 'duplicate'
    if (held && !final && next.version < held.version) return 'stale'
    await tx.put<Stored>(key, { version: Math.max(next.version, held?.version ?? 0) })
    if (held?.row) await reindex(tx, resource, held.row, undefined)
    if (resource === 'users') await personChanged(tx, id, deleted, true)
    return deleted ? 'duplicate' : 'applied'
  }
  if (deleted && (final || next.version <= held.version)) return 'gone'
  if (held && next.version < held.version) return 'stale'
  // The first creation time stands: it is the record's place in the list, and must not move under a reader.
  const born = held?.row?.createdAt
  const row = born === undefined ? next.row : ordered({ ...next.row, createdAt: born }, resource)
  if (held && next.version === held.version) return same(held.row, row) ? 'duplicate' : 'conflict'
  await tx.put<Stored>(key, { version: next.version, row })
  await reindex(tx, resource, held?.row, row)
  if (resource === 'users') await personChanged(tx, id, deleted, false)
  return 'applied'
}

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** The body as JSON, or nothing when it is too large or not JSON. */
async function json(request: Request): Promise<unknown> {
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
    return JSON.parse(new TextDecoder().decode(all))
  } catch {
    return
  }
}

/** The batch and the producer's name for itself, or nothing when it cannot be read as one. */
async function batch(request: Request): Promise<{ events: unknown[]; source: unknown } | undefined> {
  const body = await json(request)
  const events = isObject(body) ? body.events : undefined
  if (Array.isArray(events) && events.length && events.length <= MAX_EVENTS)
    return { events, source: (body as Record<string, unknown>).source }
}

/** Who a batch comes from: what its binding declares (`door`, `declared`), and what its producer says of itself. */
interface Claim { door: string | null; declared: string | null; said: unknown }
const isProducer = (value: unknown): value is string => typeof value === 'string' && PRODUCER_SOURCE.test(value)

/**
 * How the reader judges a source, from its own settings and no producer's. `expected`: the only name a door may carry.
 * `strict`: nothing is taken unless that name is declared, the producer says who it is and its binding declares the same.
 * `separate`: this index was opened apart from the first one.
 */
export interface SourceRules { strict?: boolean; expected?: string; separate?: boolean }

/** The index the reader's settings ask for: the first, or one opened beside it. None for a name not understood. */
export function indexNamed(chosen: string | undefined) {
  if (chosen === undefined) return 'summaries/v1'
  if (typeof chosen === 'string' && DOOR_SOURCE.test(chosen)) return `summaries/v1/${chosen}`
}

/** What the reader says of the index its settings name, or nothing where the name reaches none. */
export function indexInUse(chosen: string | undefined) {
  if (indexNamed(chosen) === undefined) return
  return chosen === undefined ? { separate: false } : { separate: true, name: chosen }
}

/** Why this batch's source may not write here, or nothing. `pin` makes it the source from now on. */
async function refusal(tx: IndexTx, { door, declared, said }: Claim, { strict, expected, separate }: SourceRules): Promise<Omit<Stopped, 'at'> | undefined> {
  if (!door) return { reason: 'undeclared' }
  // Before anything can be pinned: a name mistyped on the first deployment would otherwise become the source.
  if (expected !== undefined && door !== expected) return { reason: 'misnamed' }
  // An index opened to recover from a wrong source must not take whichever writes first.
  if ((strict || separate) && expected === undefined) return { reason: 'unset' }
  if (said !== undefined && !isProducer(said)) return { reason: 'other' }
  // What the binding declares is held to even by an empty index: settings copied to another Worker carry it along.
  if (declared !== null && (!isProducer(declared) || (said !== undefined && said !== declared))) return { reason: 'mismatch' }
  const held = await tx.get<Identity>('source/pinned')
  // `pinned`: the reader's own settings vouch for this source and the records held are another's, so the setting is
  // not what is wrong. Without that word there is no telling which of the two is right.
  if (held && held.door !== door) return expected === undefined ? { reason: 'other' } : { reason: 'pinned', held: held.door }
  if (strict && said === undefined) return { reason: 'missing' }
  if (held?.producer !== undefined && held.producer !== said) {
    // The same name: only a binding that declares this producer tells it from a copied line.
    const confirmed = expected !== undefined && said !== undefined && declared === said
    return { reason: confirmed ? 'pinned' : 'other' }
  }
  if (strict && declared === null) return { reason: 'unconfirmed', offered: said as string }
}
async function pin(tx: IndexTx, door: string, source: unknown) {
  const producer = source as string | undefined
  const held = await tx.get<Identity>('source/pinned')
  if (!held || held.producer !== producer) await tx.put<Identity>('source/pinned', { door, ...(producer && { producer }) })
}

/** What is known of a resource's records as a whole, or nothing while no producer has spoken or been refused. */
async function source(tx: IndexTx, resource: IndexResource, now: number, separate?: boolean): Promise<Whole | undefined> {
  const refused = await tx.get<Stopped>('source/refused')
  const stopped = refused && now - refused.at <= COVERAGE_LASTS_MS ? refused : undefined
  const heard = await tx.get<number>(`heard/${resource}`)
  // Refused and never fed: said as an empty part, so that the reason is seen.
  if (heard === undefined) return stopped && { asOf: stopped.at, since: stopped.at, partial: true, stopped }
  const claim = await tx.get<Coverage>(`coverage/${resource}`)
  // A promise made before a refusal may be that of a source that has since moved: only a later one counts.
  // Nor in an index opened later: what the producer had already delivered to the first one is not here.
  const complete = !separate && claim?.complete === true && now - claim.version <= COVERAGE_LASTS_MS &&
    (!refused || claim.received > refused.at)
  return { asOf: heard, ...(complete ? { since: claim.since } : { since: heard, partial: true }), ...(stopped && { stopped }) }
}

type Whole = { asOf: number; since: number; partial?: boolean; stopped?: Stopped }
/** What answers the question, or nothing when it is not one of the contract's. */
function list(resource: IndexResource, body: unknown) {
  const ask = question(body)
  // Only requests wait for action.
  if (!ask || (resource === 'users' && ask.order === 'attention')) return
  return (tx: IndexTx, whole: Whole): Promise<object> => page(tx, resource, ask, whole)
}
function numbers(resource: IndexResource, body: unknown) {
  const windows = windowsAsked(body)
  if (!windows) return
  return async (tx: IndexTx, whole: Whole): Promise<object> => ({ ...whole, tally: await figures(tx, resource, windows) })
}

export function recordIndex(storage: IndexStorage, now: () => number = Date.now, rules: SourceRules = {}) {
  return {
    /** The producer's door. */
    async events(request: Request): Promise<Response> {
      if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/events') return reply(404, {})
      try {
        const sent = await batch(request)
        if (!sent) return reply(400, {})
        return await storage.transaction(async (tx) => {
          const door = request.headers.get('x-admin-source')
          const refused = await refusal(tx, { door, declared: request.headers.get('x-admin-producer'), said: sent.source }, rules)
          if (refused) {
            await tx.put<Stopped>('source/refused', { ...refused, at: now() })
            return reply(409, { refused: refused.reason })
          }
          const outcomes: EventOutcome[] = []
          for (const event of sent.events) {
            const next = change(event, now())
            if (!next) {
              outcomes.push('rejected')
              continue
            }
            outcomes.push(await apply(tx, next, now()))
            const heard = `heard/${next.resource}`
            await tx.put(heard, Math.max(next.version, (await tx.get<number>(heard)) ?? 0))
          }
          // A source is one that has given something: a batch of rubbish pins no one.
          if (outcomes.some((outcome) => outcome !== 'rejected')) await pin(tx, door!, sent.source)
          return reply(200, { results: outcomes })
        })
      } catch {
        return reply(503, {})
      }
    },
    /** The console's door. It only reads: the question comes by POST, so that it stays out of the address. */
    async read(request: Request): Promise<Response> {
      const [, resource, kind] = /^\/v1\/(requests|users)\/(query|figures)$/.exec(new URL(request.url).pathname) ?? []
      if (request.method !== 'POST' || !resource) return reply(404, {})
      const from = resource as IndexResource
      try {
        const body = await json(request)
        const answer = kind === 'figures' ? numbers(from, body) : list(from, body)
        if (!answer) return reply(400, {})
        return await storage.transaction(async (tx) => {
          const whole = await source(tx, from, now(), rules.separate)
          // No producer yet: an empty list here would read as "none", so it is "not connected".
          return whole ? reply(200, await answer(tx, whole)) : reply(501, {})
        })
      } catch {
        return reply(503, {})
      }
    },
  }
}

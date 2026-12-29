/**
 * The read layer behind the requests, people and partners screens. A source hands over records; only the
 * contract's fields leave, each one checked, with identity masked and free text scrubbed. A person's name does not
 * leave at all, and a partner's only when the source says it is a company. A field the source did
 * not give is left out. What the caller may not see is removed before search, sort and filter run.
 */
import {
  ApiError, APPOINTMENT_STAGES, ATTENTION, CURSOR, MAX_PAGE, REQUEST_STATUSES,
  type Feature, type Page, type PageAsk, type PartnerRow, type Permission, type Query, type RequestExtras, type RequestRow, type RequestStatus,
  type RequestView, type SourcePage, type Unavailable, type UserRow, STOP_REASONS, type Stopped, type IndexInUse, DOOR_SOURCE, PRODUCER_SOURCE,
} from '../../../../shared/contracts/admin/index.js'
import { runQuery, statusCounts } from '../src/api/query.js'
import { readQuery } from './lists.js'
import type { AdminServerOptions, PagedSource, SourceData } from './ports.js'
import { maskPhone, opaque, scrub } from './redact.js'
import { isNotConnected, within } from './source.js'

export const RECORD_LISTS = ['requests', 'users', 'partners'] as const
export type RecordList = (typeof RECORD_LISTS)[number]

/** Checks a value and returns what may be published of it, or throws: a malformed source is never half shown. */
type Read = (value: unknown) => unknown
const bad = (): never => { throw new Error('malformed source value') }
const number: Read = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : bad())
const flag: Read = (v) => (typeof v === 'boolean' ? v : bad())
const string = (v: unknown): string => (typeof v === 'string' ? v : bad())
const text: Read = (v) => scrub(string(v))
const id: Read = (v) => (opaque(string(v)) ? v : bad())
const oneOf = (...values: readonly string[]): Read => (v) => (values.includes(string(v)) ? v : bad())
const list = (item: Read): Read => (v) => (Array.isArray(v) ? v.map(item) : bad())
const phone: Read = (v) => /^•••• \d{4}$/.test(string(v)) ? string(v) : maskPhone(string(v))

interface Field { read: Read; required?: boolean; needs?: Permission }
type Schema<T> = { [K in keyof Required<T>]: Field }
const f = (read: Read, extra: Omit<Field, 'read'> = {}): Field => ({ read, ...extra })
const required = { required: true }
const money = { needs: 'finance.view' as const }
const partnerIdentity = { needs: 'partners.view' as const }

const REQUEST: Schema<RequestRow> = {
  id: f(id, required), status: f(oneOf(...REQUEST_STATUSES), required),
  userId: f(id, { needs: 'users.view' }), createdAt: f(number), updatedAt: f(number), completedAt: f(number),
  category: f(text), city: f(text), language: f(text), need: f(text),
  priority: f(oneOf('critical', 'high', 'normal', 'low')), assigneeId: f(id), firstResponseMs: f(number), offersCount: f(number),
  costUsd: f(number, money), stuckReason: f(text), suggestedAction: f(text), attentionSince: f(number), retries: f(number), version: f(number),
}
const USER: Schema<UserRow> = {
  id: f(id, required), phone: f(phone), requestCity: f(text), language: f(text), country: f(text), city: f(text),
  createdAt: f(number), lastActiveAt: f(number), status: f(oneOf('active', 'blocked', 'deletion_requested', 'deleted')),
  requests: f(number), costUsd: f(number, money), rating: f(number), complaints: f(number), abuseFlags: f(number),
  preferences: f(list(text)), version: f(number),
}
const PARTNER: Schema<Omit<PartnerRow,'lastPhoneVerification'>> = {
  id: f(id, required), name: f(text), kind: f(oneOf('company', 'individual')), guest: f(flag),
  phone: f(phone), status: f(oneOf('pending', 'verified', 'suspended', 'rejected')), available: f(flag), city: f(text),
  coverage: f(list(text)), services: f(list(text)), branches: f(number), responseRate: f(number), acceptRate: f(number),
  completionRate: f(number), rating: f(number), complaints: f(number), createdAt: f(number), lastResponseAt: f(number),
  suspendReason: f(text), version: f(number),
}
const ROWS = {
  requests: { permission: 'requests.view', schema: REQUEST as Record<string, Field>, search: ['id', 'userId', 'city', 'category', 'need'] },
  users: { permission: 'users.view', schema: USER as Record<string, Field>, search: ['id', 'phone', 'city', 'requestCity', 'language', 'country'] },
  partners: { permission: 'partners.view', schema: PARTNER as Record<string, Field>, search: ['id', 'name', 'phone', 'city', 'services'] },
} as const

/** The record as the caller may see it. Anything not in the schema is dropped here. */
function publish<T>(record: unknown, schema: Record<string, Field>, permissions: readonly Permission[]): T {
  if (typeof record !== 'object' || record === null) bad()
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(schema)) {
    const value = (record as Record<string, unknown>)[key]
    if (value === undefined || value === null) {
      if (field.required) bad()
      continue
    }
    const published = field.read(value)
    if (!field.needs || permissions.includes(field.needs)) out[key] = published
  }
  return out as T
}

/** The name may be a person's unless the record says otherwise, so it goes only with `company`. */
function companyOnly<T extends object>(record: T, name: string, kind: string): T {
  const out = record as Record<string, unknown>
  if (out[kind] !== 'company') delete out[name]
  return record
}

/** Yes-or-no filters the screens offer, worked out from the field that answers each. */
const DERIVED: Record<RecordList, Record<string, string>> = {
  requests: { hasOffers: 'offersCount' }, users: { abusive: 'abuseFlags', complained: 'complaints' }, partners: {},
}

const derive = (resource: RecordList, row: Record<string, unknown>) => {
  for (const [key, from] of Object.entries(DERIVED[resource]))
    if (typeof row[from] === 'number') row[key] = row[from] > 0 ? 'yes' : 'no'
  return row
}

/**
 * A filter or period the records cannot answer would come back empty and read as "none", so it is refused:
 * `forbidden` for a field the caller may not see, `not_provided` for one the source does not give.
 */
function answerable(resource: RecordList, rows: readonly Record<string, unknown>[], query: Query, permissions: readonly Permission[]) {
  const schema = ROWS[resource].schema
  const given = (key: string) => rows.some((row) => key in row)
  for (const [key, value] of Object.entries(query.filters ?? {})) {
    if (!value) continue
    const needs = Object.hasOwn(schema, key) ? schema[key]!.needs : undefined
    if (needs && !permissions.includes(needs)) throw new ApiError('forbidden')
    if (rows.length && !given(key)) throw new ApiError('not_provided')
  }
  if (query.from === undefined && query.to === undefined) return
  const field = query.timeField ?? 'createdAt'
  // Only what was completed has a completion time; every record has the others.
  const needing = field === 'completedAt' ? rows.filter((row) => row.status === 'completed') : rows
  if (!needing.every((row) => field in row)) throw new ApiError('not_provided')
}

/**
 * Every record as the caller may see it, or a throw: one wrong value or a repeated id rejects them all.
 * The overview asks the same of a source, so it never counts what the list would refuse.
 */
export function publishRows(resource: RecordList, records: readonly unknown[], permissions: readonly Permission[]) {
  const published = records.map((row) => publish<{ id: string }>(row, ROWS[resource].schema, permissions))
  // Before search and sort, so a hidden name cannot be found by probing for it.
  const rows = resource === 'partners' ? published.map((row) => companyOnly(row, 'name', 'kind')) : published
  if (new Set(rows.map((row) => row.id)).size !== rows.length) bad()
  return rows
}

/** Whether the source says it read only a part. Anything but a yes or no would leave that unknown. */
export function isPartial(data: SourceData<unknown>) {
  if (data.partial !== undefined && typeof data.partial !== 'boolean') bad()
  return data.partial === true
}

/** A source's word that it is refusing events: one of the known reasons and a time, and nothing else of it. */
export function stoppedBy(value: unknown): Stopped | undefined {
  if (value === undefined) return
  const { reason, at, offered, held } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  if (!STOP_REASONS.includes(reason as Stopped['reason']) || !Number.isFinite(at)) bad()
  if (offered !== undefined && (reason !== 'unconfirmed' || typeof offered !== 'string' || !PRODUCER_SOURCE.test(offered))) bad()
  if (held !== undefined && (reason !== 'pinned' || typeof held !== 'string' || !DOOR_SOURCE.test(held))) bad()
  return {
    reason: reason as Stopped['reason'], at: at as number,
    ...(offered !== undefined && { offered: offered as string }), ...(held !== undefined && { held: held as string }),
  }
}

/** `not_connected` without a source; `unavailable` when it fails, is late or sends something else than agreed. */
async function read(options: AdminServerOptions, resource: RecordList, permissions: readonly Permission[]) {
  const source = options.sources?.[resource] as (() => Promise<SourceData<unknown>>) | undefined
  if (!source) throw new ApiError('not_connected')
  try {
    const data = await within(source, options.sourceTimeoutMs)
    if (!Array.isArray(data?.rows) || !Number.isFinite(data.asOf) || !Number.isFinite(data.since)) bad()
    return { rows: publishRows(resource, data.rows, permissions), asOf: data.asOf, since: data.since, partial: isPartial(data) }
  } catch (error) {
    if (isNotConnected(error)) throw error
    options.onError?.(error)
    throw new ApiError('unavailable')
  }
}

/** A source read a page at a time answers only these; anything else it could only answer by reading all it has. */
const PAGED = {
  requests: { filters: ['id', 'userId', 'status', 'priority', 'city', 'category', 'language', 'hasOffers'], times: ['createdAt', 'completedAt'] },
  users: { filters: ['id', 'status', 'city', 'language', 'country'], times: ['createdAt'] },
} as const
type PagedList = keyof typeof PAGED
const WHOLE_ID = { requests: /^rq_[a-p]{24}$/, users: /^us_[a-p]{24}$/ }
/** Longer than any word a record holds, so it matches nothing; the source would refuse the question. */
const MAX_SEARCH = 100
const MAX_FILTER = 400

const pagedSource = (options: AdminServerOptions, resource: RecordList) => {
  const source = options.sources?.[resource]
  return typeof source === 'object' ? { resource: resource as PagedList, source: source as PagedSource<unknown> } : undefined
}

/** What to ask the source, after refusing what the caller may not ask and what the source cannot answer. */
function pageQuestion(resource: PagedList, query: Query, permissions: readonly Permission[]): { ask: PageAsk; sortable: string } {
  const schema = ROWS[resource].schema
  let filters: Record<string, string> = Object.fromEntries(Object.entries(query.filters ?? {}).filter(([, value]) => value !== ''))
  for (const key of Object.keys(filters)) {
    const needs = Object.hasOwn(schema, key) ? schema[key]!.needs : undefined
    if (needs && !permissions.includes(needs)) throw new ApiError('forbidden')
    if (!(PAGED[resource].filters as readonly string[]).includes(key)) throw new ApiError('not_provided')
  }
  const { from, to, timeField = 'createdAt', cursor } = query
  if ((from !== undefined || to !== undefined) && !(PAGED[resource].times as readonly string[]).includes(timeField))
    throw new ApiError('not_provided')
  if (cursor !== undefined && !CURSOR.test(cursor)) throw new ApiError('invalid')

  // The queue of requests needing action is the one other order the source keeps.
  const chosen = filters.status?.split(',')
  const queue = resource === 'requests' && query.sort === 'attentionSince' && !!chosen && chosen.every((s) => ATTENTION.includes(s as RequestStatus))
  const sortable = queue ? 'attentionSince' : 'createdAt'

  // No word a record holds has a digit, so one with a digit matches nothing: it is not sent, being likely a phone number.
  let q = query.q?.trim() || undefined
  if ([q ?? '', ...Object.values(filters)].some((value) => /\p{Nd}/u.test(value)) ||
    (q?.length ?? 0) > MAX_SEARCH || Object.values(filters).some((value) => value.length > MAX_FILTER)) {
    filters = { id: '-' }
    q = undefined
  } else if (q && resource === 'requests' && WHOLE_ID.users.test(q) && !filters.userId && permissions.includes('users.view')) {
    filters.userId = q
    q = undefined
  } else if (q && WHOLE_ID[resource].test(q) && !filters.id) {
    filters.id = q
    q = undefined
  }
  return {
    sortable,
    ask: {
      filters, order: queue ? 'attention' : 'created', dir: query.sort === sortable ? (query.dir ?? 'desc') : 'desc',
      limit: Math.min(Math.max(Math.floor(query.pageSize ?? 25), 1), MAX_PAGE),
      ...(q && { q }), ...(from !== undefined && { from }), ...(to !== undefined && { to }),
      ...((from !== undefined || to !== undefined) && { timeField: timeField as PageAsk['timeField'] }),
      ...(cursor && { cursor }),
    },
  }
}

const whole = (value: unknown) => Number.isInteger(value) && (value as number) >= 0
const words = (value: unknown) => Array.isArray(value) && value.every((v) => typeof v === 'string')

/** One page, checked as strictly as a whole list: anything off the contract rejects it all. */
async function readPage(options: AdminServerOptions, resource: PagedList, source: PagedSource<unknown>, permissions: readonly Permission[], ask: PageAsk) {
  try {
    const data: SourcePage<unknown> = await within(() => source.page(ask), options.sourceTimeoutMs)
    const { rows, asOf, since, next, prev, total, counts, fields, dated } = data ?? {}
    if (
      !Array.isArray(rows) || rows.length > ask.limit || !Number.isFinite(asOf) || !Number.isFinite(since) ||
      ![next, prev].every((c) => c === undefined || (typeof c === 'string' && CURSOR.test(c))) ||
      !(total === undefined || whole(total)) || !words(fields) || !words(dated) ||
      !(counts === undefined || (typeof counts === 'object' && counts !== null &&
        Object.entries(counts).every(([status, n]) => (REQUEST_STATUSES as readonly string[]).includes(status) && whole(n))))
    ) bad()
    // Cursors and lookups are by derived id: a record under another id would be listed and never found again.
    if (!rows.every((row) => WHOLE_ID[resource].test((row as { id?: string } | null)?.id ?? ''))) bad()
    return { rows: publishRows(resource, rows, permissions), asOf, since, partial: isPartial(data as SourceData<unknown>), stopped: stoppedBy(data.stopped), next, prev, total, counts, fields, dated }
  } catch (error) {
    if (isNotConnected(error)) throw error
    options.onError?.(error)
    throw new ApiError('unavailable')
  }
}

async function listPage(
  options: AdminServerOptions, permissions: readonly Permission[], resource: PagedList, source: PagedSource<unknown>, query: Query,
): Promise<Page<object>> {
  const { ask, sortable } = pageQuestion(resource, query, permissions)
  const data = await readPage(options, resource, source, permissions, ask)
  const schema = ROWS[resource].schema
  const given = data.fields.filter((key) => Object.hasOwn(schema, key) && (!schema[key]!.needs || permissions.includes(schema[key]!.needs!)))
  const fields = [...given, ...Object.entries(DERIVED[resource]).flatMap(([key, from]) => (given.includes(from) ? [key] : []))]
  // As for a whole list: an empty answer to a question the records cannot answer would read as "none".
  for (const [key, value] of Object.entries(query.filters ?? {}))
    if (value && key !== 'id' && fields.length && !fields.includes(key)) throw new ApiError('not_provided')
  if (ask.timeField && !data.dated.includes(ask.timeField)) throw new ApiError('not_provided')
  const { asOf, since, partial, stopped, next, prev, total, counts } = data
  return {
    rows: data.rows.map((row) => derive(resource, row as Record<string, unknown>)),
    page: 1, pageSize: ask.limit, asOf, since, fields, cursors: { next, prev }, sortable: [sortable],
    // A part is never counted: a source gone silent still holds the counters of when it spoke last.
    ...(!partial && total !== undefined && { total }),
    ...(!partial && resource === 'requests' && counts && { counts }),
    ...(partial && { partial }),
    ...(stopped && { stopped }),
  }
}

export async function listRecords(
  options: AdminServerOptions, permissions: readonly Permission[], resource: RecordList, body: Record<string, unknown>,
): Promise<Page<object>> {
  const query = readQuery(body)
  const paged = pagedSource(options, resource)
  if (paged) return listPage(options, permissions, paged.resource, paged.source, query)
  const { rows, asOf, since, partial } = await read(options, resource, permissions)
  const shown = rows.map((row) => derive(resource, row as Record<string, unknown>))
  if (resource === 'partners' && permissions.includes('comms.view') && options.partnerProof && query.filters?.id) {
    const selected = shown.find(r => r.id === query.filters!.id)
    if (selected && typeof selected.id === 'string' && selected.phone)
      selected.lastPhoneVerification = await options.partnerProof(selected.id).catch(() => undefined)
  }
  answerable(resource, shown, query, permissions)
  const fields = [...new Set(shown.flatMap((row) => Object.keys(row)))]
  const timeField = query.from === undefined && query.to === undefined ? query.timeField : (query.timeField ?? 'createdAt')
  const choices = options.live ? Object.fromEntries(['city','services','category','requestCity'].map(key => [
    key, [...new Set(shown.flatMap(row => [row[key]].flat()).filter((v): v is string => typeof v === 'string' && !!v))].sort(),
  ])) : undefined
  const counts = resource === 'requests' && (!partial || options.live) ? statusCounts(shown) : undefined
  return {
    ...runQuery<object>(shown, { ...query, timeField }, ROWS[resource].search), asOf, since, fields, ...(choices && { choices }),
    ...(counts && { counts }), ...(partial && { partial }),
  }
}

const EXTRAS: { [K in keyof Required<RequestExtras>]: Record<string, Field> } = {
  contacts: {
    partnerId: f(id, partnerIdentity), partnerName: f(text, partnerIdentity),
    partnerKind: f(oneOf('company', 'individual'), partnerIdentity), status: f(oneOf('accepted', 'sent', 'delivered', 'read', 'failed')), at: f(number),
  },
  offers: {
    partnerName: f(text, partnerIdentity), partnerKind: f(oneOf('company', 'individual'), partnerIdentity), price: f(number, required), currency: f(text, required), kind: f(oneOf('total', 'visit')),
    slot: f(text), note: f(text), at: f(number), withdrawn: f(flag),
  },
  approvals: { decision: f(oneOf('pending', 'approved', 'rejected'), required), what: f(text), at: f(number) },
  appointments: { stage: f(oneOf(...APPOINTMENT_STAGES)), what: f(text), at: f(number) },
  errors: { code: f(text, required), text: f(text), at: f(number) },
}

export async function requestView(options: AdminServerOptions, permissions: readonly Permission[], requestId: string): Promise<RequestView> {
  const paged = pagedSource(options, 'requests')
  // Such a source knows records by derived ids only: anything else in the address is not sent to it.
  if (paged && !WHOLE_ID.requests.test(requestId)) throw new ApiError('not_found')
  const { rows } = paged
    ? await readPage(options, paged.resource, paged.source, permissions, { filters: { id: requestId }, order: 'created', dir: 'desc', limit: 1 })
    : await read(options, 'requests', permissions)
  const row = rows.find((r) => r.id === requestId) as RequestRow | undefined
  if (!row) throw new ApiError('not_found')
  const source = options.sources?.requestDetail
  if (!source) return { ...row, detail: 'not_connected' }
  try {
    const extras = await within(() => source(row.id), options.sourceTimeoutMs)
    if (typeof extras !== 'object' || extras === null) bad()
    const sections = Object.entries(EXTRAS).flatMap(([key, schema]) => {
      const items = (extras as Record<string, unknown>)[key]
      if (items === undefined) return []
      return [[key, Array.isArray(items) ? items.map((item) => companyOnly(publish<object>(item, schema, permissions), 'partnerName', 'partnerKind')) : bad()]]
    })
    return { ...row, ...(Object.fromEntries(sections) as RequestExtras) }
  } catch (error) {
    options.onError?.(error)
    return { ...row, detail: 'failed' }
  }
}

/**
 * Which index the reader's settings put the records in. Only a clear answer stands for the first one: a reader that
 * fails, is late, is too old to know the question or says something else leaves it unverified, and no name goes on.
 */
export async function indexInUse(options: AdminServerOptions): Promise<IndexInUse> {
  const source = options.sources?.index
  if (!source) return {}
  try {
    const { separate, name } = (await within(source, options.sourceTimeoutMs)) as { separate?: unknown; name?: unknown }
    if (separate === false) return {}
    if (separate !== true || typeof name !== 'string' || !DOOR_SOURCE.test(name)) bad()
    return { separate: name as string }
  } catch (error) {
    options.onError?.(error)
    return { unverified: true }
  }
}

/** What this deployment cannot serve, so that the console closes those doors instead of failing behind them. */
export function unavailable(options: AdminServerOptions): Partial<Record<Feature, Unavailable>> {
  const out: Partial<Record<Feature, Unavailable>> = {
    ai: 'not_built', comms: 'not_built', finance: 'not_built', support: 'not_built', system: 'not_built', coverage: 'not_built', recordActions: 'not_built', reveal: 'not_built',
  }
  if (options.live) {
    delete out.system
    delete out.comms
    delete out.ai
    delete out.support
    delete out.finance
  }
  for (const resource of RECORD_LISTS) if (!options.sources?.[resource]) out[resource] = 'not_connected'
  if (options.sources?.contact) delete out.reveal
  if (out.requests) out.urgent = out.requests
  return out
}

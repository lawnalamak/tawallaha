/**
 * How a large source is read: a page at a time, from a cursor, in the order records were created.
 * A cursor marks a place, not a page number, so what is added or removed elsewhere moves nothing.
 * docs/portals/admin/EVENTS.md has the whole of it.
 */
import type { RequestStatus } from './statuses.js'

export interface PageAsk {
  /** Exact match; a value with commas matches any of them. */
  filters: Record<string, string>
  /** Part of an id, or of a place, kind or language word. */
  q?: string
  from?: number; to?: number
  timeField?: 'createdAt' | 'completedAt'
  /** `attention`: requests needing action, by how long they have waited. */
  order: 'created' | 'attention'
  dir: 'asc' | 'desc'
  limit: number
  cursor?: string
}

/**
 * Why events are being refused. `undeclared`: the binding declares no name. `misnamed`: it declares another name than
 * the reader itself expects. `other`: another source than the records held came from, and no setting of the reader says
 * which is right. `pinned`: the settings vouch for this source, and the records held are another's: the wrong one was
 * taken before, or the source was changed on purpose. `mismatch`: the producer says it is not the one its binding
 * declares. `unset`: the reader declares no expected name, in the strict mode or with a separate index. In the strict
 * mode only: `missing`, the producer says nothing of itself; `unconfirmed`, the binding declares no producer.
 */
export const STOP_REASONS = ['undeclared', 'misnamed', 'unset', 'other', 'pinned', 'mismatch', 'missing', 'unconfirmed'] as const
/**
 * Said while refusals go on. It names no record; `at` is the last refusal. `offered`, with `unconfirmed` alone, is
 * what that producer says it is, for the owner to declare on its binding once sure of it. `held`, with `pinned` alone
 * and only where the two names differ, is the name the held records came in under, for the owner to tell which is right.
 */
export interface Stopped { reason: (typeof STOP_REASONS)[number]; at: number; offered?: string; held?: string }

export interface SourcePage<T> {
  rows: T[]
  asOf: number; since: number; partial?: boolean
  stopped?: Stopped
  /** Cursors for the neighbouring pages; absent where there is none. */
  next?: string; prev?: string
  /** Only when it is known without reading everything. */
  total?: number
  /** Requests only: records in each status, over all of them. Never from a partial reading. */
  counts?: Partial<Record<RequestStatus, number>>
  /** The fields at least one record has. */
  fields: string[]
  /** The time fields that every record which should have one does have. */
  dated: string[]
}

export const MAX_PAGE = 200
/** `a.` leads on from a record, `b.` back from one. The rest is the record's place: a time and a derived id. */
export const CURSOR = /^[ab]\.\d{13}:(rq|us)_[a-p]{24}$/

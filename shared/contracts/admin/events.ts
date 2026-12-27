/**
 * What a producer tells the console's summary index, over a private service binding only. The rules are in
 * docs/portals/admin/EVENTS.md. A producer may copy this file as it is.
 *
 * There is no field for a message, a phone number or a name, and an event carrying any field not named here is
 * refused whole.
 */
import type { RequestRow, UserRow } from './records.js'

export type RequestSummary = Pick<RequestRow,
  'id' | 'status' | 'userId' | 'createdAt' | 'updatedAt' | 'completedAt' | 'category' | 'city' | 'language' |
  'priority' | 'firstResponseMs' | 'offersCount' | 'retries' | 'attentionSince'>

export type UserSummary = Pick<UserRow, 'id' | 'language' | 'country' | 'city' | 'createdAt' | 'lastActiveAt' | 'requests'> & {
  status?: 'active' | 'blocked' | 'deletion_requested'
}

export type IndexResource = 'requests' | 'users'

/**
 * `version` is the producer's clock in milliseconds at the change, higher than any it sent before for that record.
 * An `upsert` carries the whole summary: it replaces the earlier one.
 */
export type IndexEvent =
  | { type: 'upsert'; resource: 'requests'; version: number; record: RequestSummary }
  | { type: 'upsert'; resource: 'users'; version: number; record: UserSummary }
  | { type: 'delete'; resource: IndexResource; version: number; id: string }
  /** `complete`: every record changed since `since` has been sent and acknowledged. It lapses unless repeated. */
  | { type: 'coverage'; resource: IndexResource; version: number; complete: boolean; since: number }

/** One per event, in order. Only `rejected` and `conflict` mean the producer has something to fix. */
export type EventOutcome = 'applied' | 'duplicate' | 'stale' | 'gone' | 'conflict' | 'rejected'
export interface EventsReply { results: EventOutcome[] }

/**
 * The index takes one source's events. The door's identity is `props.source` of the producer's service binding; a
 * producer may also name itself in the body (`source`), with something that changes when its derived ids would.
 */
export const DOOR_SOURCE = /^[a-z0-9][a-z0-9-]{0,63}$/
export const PRODUCER_SOURCE = /^sr_[a-p]{24}$/

export const MAX_EVENTS = 100
/** How long a `complete` promise is believed. */
export const COVERAGE_LASTS_MS = 60 * 60_000

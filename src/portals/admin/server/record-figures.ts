/**
 * The overview's numbers, counted where the records are. Only the records created or completed in the periods asked
 * about are read; what concerns every record comes from the counters. Nothing but numbers and dates leaves.
 */
import {
  ATTENTION, DAY, MAX_CUSTOM_DAYS, requestCounter, TERMINAL, userCounter,
  type IndexResource, type Range, type RequestTally, type UserTally, type Windows,
} from '../../../../shared/contracts/admin/index.js'
import type { IndexTx } from './record-index.js'
import { positions, recordAt, stamp, tallyOf } from './record-pages.js'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function range(value: unknown): value is Range {
  if (!isObject(value) || Object.keys(value).length !== 2) return false
  const { from, to } = value
  return Number.isInteger(from) && Number.isInteger(to) && (from as number) >= 0 && (to as number) > (from as number) &&
    (to as number) - (from as number) <= (MAX_CUSTOM_DAYS + 1) * DAY
}

/** The windows if the question is exactly one of the contract's, or nothing. */
export function windowsAsked(body: unknown): Windows | undefined {
  if (!isObject(body) || Object.keys(body).length !== 4) return
  const { current, previous, days, offsetMinutes } = body
  if (!range(current) || !range(previous) || !range(days) || !Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes as number) > 840) return
  return { current, previous, days, offsetMinutes: offsetMinutes as number }
}

/** Every record whose list position falls inside the ranges, oldest first. */
async function each(tx: IndexTx, resource: IndexResource, list: string, ranges: Range[], seen: Map<string, boolean>, take: (row: any) => void) {
  const from = stamp(Math.min(...ranges.map((r) => r.from)))
  const to = stamp(Math.max(...ranges.map((r) => r.to)))
  for await (const at of positions(tx, [list], from, to, false)) {
    const row = await recordAt(tx, resource, at.slice(14), seen)
    if (row) take(row)
  }
}

export async function figures(tx: IndexTx, resource: IndexResource, windows: Windows): Promise<RequestTally | UserTally> {
  const tally = await tallyOf(tx, resource)
  const { total, given } = tally
  const undated = total - (given.createdAt ?? 0)
  const { current, previous, days } = windows
  const seen = new Map<string, boolean>()
  if (resource === 'users') {
    const counter = userCounter(windows)
    await each(tx, resource, 'o/users/', [current, previous], seen, (row) => counter.created(row))
    return counter.tally({ total, undated })
  }
  const counter = requestCounter(windows)
  await each(tx, resource, 'o/requests/', [current, previous, days], seen, (row) => counter.created(row))
  await each(tx, resource, 'd/', [current, previous], seen, (row) => counter.completed(row))
  const inStatus = (statuses: readonly string[]) => statuses.reduce((sum, s) => sum + (tally.status[s] ?? 0), 0)
  return counter.tally({
    total, undated, open: total - inStatus(TERMINAL), stuck: inStatus(ATTENTION),
    anonymous: total - ((given.userId ?? 0) - tally.hidden), unfinished: tally.unfinished,
    offerless: total - (given.offersCount ?? 0), answered: given.firstResponseMs ?? 0,
  })
}

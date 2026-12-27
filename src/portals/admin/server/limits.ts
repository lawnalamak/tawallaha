/**
 * Failure counters. An attempt is counted before it is checked, so parallel guesses cannot all slip through;
 * a correct answer hands its own attempt back without forgiving earlier failures.
 */
import { ApiError } from '../../../../shared/contracts/admin/index.js'
import type { AttemptRecord, StoreTx } from './ports.js'

export const MINUTE = 60_000
const MAX_TRIES = 5
const LOCK_MS = 15 * MINUTE
const IP_MAX = 30
const IP_WINDOW_MS = 15 * MINUTE
const FORGET_MS = 24 * 60 * MINUTE

export interface Reservation {
  /** This attempt is the last one allowed: if it fails, the account is now locked. */
  last: boolean
}

const fresh = (row: AttemptRecord | undefined, now: number): AttemptRecord =>
  !row || row.expiresAt <= now || (row.lockedUntil !== 0 && row.lockedUntil <= now) ? { count: 0, lockedUntil: 0, expiresAt: 0 } : row

/** Counts one attempt against the address and, when given, the account. Throws `locked` without counting. */
export async function reserve(tx: StoreTx, now: number, ip: string, account?: string): Promise<Reservation> {
  const address = fresh(await tx.get('attempts', `ip:${ip}`), now)
  const own = account === undefined ? undefined : fresh(await tx.get('attempts', `account:${account}`), now)
  if (address.count >= IP_MAX || (own?.lockedUntil ?? 0) > now) throw new ApiError('locked')
  await tx.put('attempts', `ip:${ip}`, { count: address.count + 1, lockedUntil: 0, expiresAt: address.count ? address.expiresAt : now + IP_WINDOW_MS })
  if (!own) return { last: false }
  const count = own.count + 1
  await tx.put('attempts', `account:${account}`, { count, lockedUntil: count >= MAX_TRIES ? now + LOCK_MS : 0, expiresAt: now + FORGET_MS })
  return { last: count >= MAX_TRIES }
}

/** Hands back an attempt that turned out to be correct. */
export async function release(tx: StoreTx, ip: string, account?: string): Promise<void> {
  for (const key of [`ip:${ip}`, ...(account === undefined ? [] : [`account:${account}`])]) {
    const row = await tx.get('attempts', key)
    if (!row) continue
    const count = Math.max(row.count - 1, 0)
    await tx.put('attempts', key, { ...row, count, lockedUntil: count >= MAX_TRIES ? row.lockedUntil : 0 })
  }
}

export const forget = (tx: StoreTx, account: string) => tx.delete('attempts', `account:${account}`)

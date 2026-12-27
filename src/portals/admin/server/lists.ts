/** The records this layer owns. Everything else has no source yet and answers `not_found`. */
import { ApiError, type Query } from '../../../../shared/contracts/admin/index.js'
import { runQuery } from '../src/api/query.js'
import { IDLE_MS } from './access.js'
import type { StaffRecord, StoreTx } from './ports.js'

export const LISTABLE = ['staff', 'sessions', 'logins', 'audit'] as const
export type Listable = (typeof LISTABLE)[number]
const SEARCHABLE: Record<Listable, readonly string[]> = {
  staff: ['name', 'email', 'role'], sessions: ['staffId', 'ip', 'device'], logins: ['staffId', 'ip'], audit: ['actorId', 'action', 'target', 'reason'],
}

/** Field by field, so a new stored field is never published by accident. */
const publicStaff = (s: StaffRecord) => ({
  id: s.id, name: s.name, email: s.email, role: s.role, mfaEnrolled: !!s.totpSealed,
  active: s.active, lastLoginAt: s.lastLoginAt, version: s.version, invited: s.invited,
})

async function rows(tx: StoreTx, resource: Listable, now: number): Promise<object[]> {
  switch (resource) {
    case 'staff': return (await tx.entries('staff')).map(([, s]) => publicStaff(s))
    case 'sessions': return (await tx.entries('sessions'))
      .filter(([, s]) => s.expiresAt > now && now - s.lastActiveAt < IDLE_MS)
      .map(([, { id, staffId, startedAt, ip, device }]) => ({ id, staffId, startedAt, ip, device }))
    case 'logins': return (await tx.entries('logins')).map(([, row]) => row)
    case 'audit': return (await tx.entries('audit')).map(([, row]) => row)
  }
}

export function readQuery(body: Record<string, unknown>): Query {
  const { q, sort, dir, page, pageSize, filters, from, to, timeField, cursor } = body
  const optional = (value: unknown, type: 'string' | 'number') => value === undefined || (type === 'number' ? Number.isFinite(value) : typeof value === 'string')
  const validFilters = filters === undefined ||
    (typeof filters === 'object' && filters !== null && !Array.isArray(filters) && Object.values(filters).every((v) => typeof v === 'string'))
  if (![q, sort, timeField, cursor].every((v) => optional(v, 'string')) || ![page, pageSize, from, to].every((v) => optional(v, 'number')) ||
      !(dir === undefined || dir === 'asc' || dir === 'desc') || !validFilters) throw new ApiError('invalid')
  return body as Query
}

export async function list(tx: StoreTx, resource: Listable, body: Record<string, unknown>, now: number) {
  const query = readQuery(body)
  // Published rows only, so search, filter and sort cannot probe a hidden field.
  return runQuery(await rows(tx, resource, now), query, SEARCHABLE[resource])
}

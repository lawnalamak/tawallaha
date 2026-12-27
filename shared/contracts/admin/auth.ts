import { ROLES, type Role } from './permissions.js'
import type { Session } from './types.js'

/** The console opens only for a complete, unexpired session with a verified second factor. Anything else is "no session". */
export function isValidSession(value: unknown, now: number): value is Session {
  const s = value as Partial<Session> | null | undefined
  return !!s && typeof s.staffId === 'string' && s.staffId !== '' && typeof s.name === 'string' && ROLES.includes(s.role as Role) &&
    Array.isArray(s.permissions) && s.mfaVerified === true && typeof s.expiresAt === 'number' && s.expiresAt > now
}

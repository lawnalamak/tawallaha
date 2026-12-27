/** Who is calling, and what their role allows right now. */
import { OWNER_ONLY, ROLE_PERMISSIONS, ROLES, type AuditEntry, type Permission, type Role, type Session } from '../../../../shared/contracts/admin/index.js'
import { digest, newId } from './http.js'
import { unavailable } from './records.js'
import { MINUTE } from './limits.js'
import type { AdminServerOptions, SessionRecord, StaffRecord, StoreTx } from './ports.js'

export const SESSION_MS = 8 * 60 * MINUTE
export const IDLE_MS = 30 * MINUTE

export interface Actor { staff: StaffRecord; session: SessionRecord; permissions: Permission[] }

/** Disabled and not-yet-activated accounts cannot act, whatever they were issued before. */
export const canSignIn = (staff: StaffRecord | undefined): staff is StaffRecord => !!staff && staff.active && !staff.invited

export async function findByEmail(tx: StoreTx, email: string): Promise<StaffRecord | undefined> {
  return (await tx.entries('staff')).find(([, staff]) => staff.email === email)?.[1]
}

/** The stored override for a role, else the contract default. The owner role is fixed. */
export async function permissionsOf(tx: StoreTx, role: Role): Promise<Permission[]> {
  const override = role === 'owner' ? undefined : await tx.get('roles', role)
  return override ? override.permissions.filter((p) => !OWNER_ONLY.includes(p)) : [...ROLE_PERMISSIONS[role]]
}

export async function matrix(tx: StoreTx): Promise<Record<Role, Permission[]>> {
  return Object.fromEntries(await Promise.all(ROLES.map(async (role) => [role, await permissionsOf(tx, role)]))) as Record<Role, Permission[]>
}

/**
 * The caller behind a session cookie, or undefined. Expired, idle, revoked and disabled look the same.
 * `renew` is true only when the person did something since the console last said so, so an unattended screen still
 * times out, whatever it refreshes on its own.
 */
export async function authenticate(tx: StoreTx, value: string, now: number, renew: boolean): Promise<Actor | undefined> {
  const key = digest(value)
  const session = await tx.get('sessions', key)
  if (!session) return undefined
  const staff = await tx.get('staff', session.staffId)
  if (session.expiresAt <= now || now - session.lastActiveAt >= IDLE_MS || !canSignIn(staff)) {
    await tx.delete('sessions', key)
    return undefined
  }
  if (renew) await tx.put('sessions', key, { ...session, lastActiveAt: now })
  return { staff, session, permissions: await permissionsOf(tx, staff.role) }
}

export async function revokeStaffSessions(tx: StoreTx, staffId: string): Promise<void> {
  for (const [key, session] of await tx.entries('sessions')) if (session.staffId === staffId) await tx.delete('sessions', key)
}

export const view = ({ staff, session, permissions }: Actor, options: AdminServerOptions): Session =>
  ({ staffId: staff.id, name: staff.name, role: staff.role, permissions, mfaVerified: true, expiresAt: session.expiresAt, basis: options.basis, unavailable: unavailable(options) })

export async function audit(tx: StoreTx, now: number, actor: StaffRecord, action: string, target: string, reason: string, result: AuditEntry['result']) {
  const id = newId('AU')
  await tx.put('audit', id, { id, at: now, actorId: actor.id, role: actor.role, action, target: target.slice(0, 200), reason: reason.slice(0, 500), result })
}

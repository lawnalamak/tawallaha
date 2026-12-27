/** Staff, session and role changes. Every other known action is permission-checked and then `not_found`. */
import { ACTIONS, ApiError, OWNER_ONLY, PERMISSIONS, ROLES, type ActionInput, type Permission, type Role } from '../../../../shared/contracts/admin/index.js'
import { audit, permissionsOf, revokeStaffSessions, type Actor } from './access.js'
import { failure, json } from './http.js'
import { createInvited, dropInvites, issueInvite, sendInvite, type Issued } from './invites.js'
import type { AdminServerOptions, StaffRecord, StoreTx } from './ports.js'

const BUILT = ['staff.add', 'staff.reinvite', 'staff.setRole', 'staff.disable', 'session.revoke', 'role.setPermission']

interface Effect {
  target: string
  /** An invitation to send once the change is stored. `created` is removed again if sending fails. */
  mail?: { staff: StaffRecord; issued: Issued; created: boolean }
}

function readInput(body: Record<string, unknown>): ActionInput {
  const { action, targetId, reason, idempotencyKey, expectedVersion, value } = body
  if (![action, targetId, reason, idempotencyKey].every((v) => typeof v === 'string') ||
      !(value === undefined || typeof value === 'string') || !(expectedVersion === undefined || Number.isInteger(expectedVersion))) throw new ApiError('invalid')
  return body as unknown as ActionInput
}

/** Validates everything before the first write, so a refusal leaves nothing behind. */
async function apply(tx: StoreTx, options: AdminServerOptions, actor: Actor, input: ActionInput, now: number): Promise<Effect> {
  const { action, targetId, value = '' } = input
  switch (action) {
    case 'staff.add': {
      const [name = '', email = '', role = ''] = value.split('|').map((part) => part.trim())
      if (!ROLES.includes(role as Role)) throw new ApiError('invalid')
      if (!options.invites) throw new Error('invite delivery is not configured')
      const staff = await createInvited(tx, name, email.toLowerCase(), role as Role)
      return { target: staff.id, mail: { staff, issued: await issueInvite(tx, staff.id, now), created: true } }
    }
    case 'staff.reinvite': {
      const staff = await tx.get('staff', targetId)
      if (!staff?.invited || !staff.active) throw new ApiError('invalid')
      if (!options.invites) throw new Error('invite delivery is not configured')
      return { target: staff.id, mail: { staff, issued: await issueInvite(tx, staff.id, now), created: false } }
    }
    case 'staff.setRole': case 'staff.disable': {
      const staff = await tx.get('staff', targetId)
      if (!staff) throw new ApiError('not_found')
      if (input.expectedVersion !== undefined && staff.version !== input.expectedVersion) throw new ApiError('conflict')
      if (staff.id === actor.staff.id) throw new ApiError('invalid')
      const owners = (await tx.entries('staff')).filter(([, s]) => s.role === 'owner' && s.active && !s.invited).length
      if (staff.role === 'owner' && !staff.invited && owners <= 1) throw new ApiError('invalid')
      if (action === 'staff.setRole' && !ROLES.includes(value as Role)) throw new ApiError('invalid')
      const change = action === 'staff.disable' ? { active: false } : { role: value as Role }
      await tx.put('staff', staff.id, { ...staff, ...change, version: staff.version + 1 })
      await revokeStaffSessions(tx, staff.id)
      if (action === 'staff.disable') await dropInvites(tx, staff.id)
      return { target: staff.id }
    }
    case 'session.revoke': {
      const found = (await tx.entries('sessions')).find(([, s]) => s.id === targetId)
      if (!found) throw new ApiError('not_found')
      await tx.delete('sessions', found[0])
      return { target: targetId }
    }
    case 'role.setPermission': {
      const role = targetId as Role
      const [permission, state] = value.split(':') as [Permission, string]
      if (!ROLES.includes(role) || role === 'owner' || !PERMISSIONS.includes(permission) || OWNER_ONLY.includes(permission) ||
          !['on', 'off'].includes(state)) throw new ApiError('invalid')
      const rest = (await permissionsOf(tx, role)).filter((p) => p !== permission)
      await tx.put('roles', role, { permissions: state === 'on' ? [...rest, permission] : rest })
      return { target: role }
    }
    default:
      throw new ApiError('not_found')
  }
}

/**
 * Runs inside the caller's transaction. Refusals are returned, not thrown, so their audit entry is kept.
 * The function form of the answer runs after commit: mail is never sent from inside a transaction.
 */
export async function act(tx: StoreTx, options: AdminServerOptions, actor: Actor, body: Record<string, unknown>, now: () => number):
Promise<Response | (() => Promise<Response>)> {
  const input = readInput(body)
  const reason = input.reason.trim()
  const record = (target: string, result: 'ok' | 'denied' | 'rejected', t: StoreTx = tx) =>
    audit(t, now(), actor.staff, input.action.slice(0, 100), target, reason, result)
  const refuse = async (code: ApiError['code'], result: 'denied' | 'rejected' = 'rejected') => {
    await record(input.targetId, result)
    return failure(code)
  }

  const needs = Object.hasOwn(ACTIONS, input.action) ? ACTIONS[input.action] : undefined
  if (!needs || !actor.permissions.includes(needs)) return refuse('forbidden', 'denied')
  if (reason.length < 5) return refuse('invalid')
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) return refuse('invalid')

  const key = `${actor.staff.id}:${input.idempotencyKey}`
  const fingerprint = JSON.stringify([input.action, input.targetId, input.value ?? ''])
  const seen = await tx.get('receipts', key)
  // Not done means the first request is still sending its mail.
  if (seen) return seen.fingerprint === fingerprint && seen.done ? json({ replayed: true }) : refuse('conflict')
  if (!BUILT.includes(input.action)) return refuse('not_found')

  let effect: Effect
  try {
    effect = await apply(tx, options, actor, input, now())
  } catch (error) {
    if (error instanceof ApiError) return refuse(error.code)
    throw error
  }
  const { mail, target } = effect
  await tx.put('receipts', key, { fingerprint, done: !mail, at: now() })
  if (!mail) {
    await record(target, 'ok')
    return json({ replayed: false })
  }

  return async () => {
    try {
      await sendInvite(options, mail.staff, mail.issued)
    } catch (error) {
      await options.store.transaction(async (t) => {
        await t.delete('invites', mail.issued.key)
        if (mail.created && (await t.get('staff', mail.staff.id))?.invited) await t.delete('staff', mail.staff.id)
        await t.delete('receipts', key)
        await record(target, 'rejected', t)
      })
      throw error
    }
    await options.store.transaction(async (t) => {
      await t.put('receipts', key, { fingerprint, done: true, at: now() })
      await record(target, 'ok', t)
    })
    return json({ replayed: false })
  }
}

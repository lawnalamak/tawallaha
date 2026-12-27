/** The only way in: a single-use link sent to an invited address, then a password and an authenticator. */
import { ApiError, MIN_PASSWORD } from '../../../../shared/contracts/admin/index.js'
import { audit, findByEmail } from './access.js'
import { CHALLENGE_MS, MAX_PASSWORD, type Context } from './auth.js'
import { digest, empty, json, newId, text, token } from './http.js'
import { MINUTE, release, reserve } from './limits.js'
import type { AdminServerOptions, InviteRecord, StaffRecord, StoreTx } from './ports.js'

const INVITE_MS = 72 * 60 * MINUTE
const MAX_CODE_TRIES = 5
const EMAIL = /^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/

export async function dropEnrollments(tx: StoreTx, staffId: string) {
  for (const [key, row] of await tx.entries('enrollments')) if (row.staffId === staffId) await tx.delete('enrollments', key)
}

/** Cancels every outstanding link and any activation started with one. */
export async function dropInvites(tx: StoreTx, staffId: string) {
  for (const [key, row] of await tx.entries('invites')) if (row.staffId === staffId) await tx.delete('invites', key)
  await dropEnrollments(tx, staffId)
}

export interface Issued { key: string; token: string; expiresAt: number }

export async function issueInvite(tx: StoreTx, staffId: string, now: number): Promise<Issued> {
  await dropInvites(tx, staffId)
  const value = token()
  const issued = { key: digest(value), token: value, expiresAt: now + INVITE_MS }
  await tx.put('invites', issued.key, { staffId, expiresAt: issued.expiresAt })
  return issued
}

export async function sendInvite(options: Pick<AdminServerOptions, 'invites' | 'origin' | 'appUrl'>, staff: StaffRecord, issued: Issued) {
  const app = options.appUrl ?? `${options.origin}/admin/`
  await options.invites!.send({ email: staff.email, name: staff.name, link: `${app}#/invite/${issued.token}`, expiresAt: issued.expiresAt })
}

/** A new, not yet activated account. Throws `invalid` for a bad or taken address. */
export async function createInvited(tx: StoreTx, name: string, email: string, role: StaffRecord['role']): Promise<StaffRecord> {
  if (!name || name.length > 120 || email.length > 254 || !EMAIL.test(email) || (await findByEmail(tx, email))) throw new ApiError('invalid')
  const staff: StaffRecord = { id: newId('ST'), name, email, role, active: true, invited: true, lastLoginAt: 0, version: 1 }
  await tx.put('staff', staff.id, staff)
  return staff
}

/**
 * For the operator, from the host and never over HTTP: invites the first owner. Refused once an owner is active.
 */
export async function createOwnerInvite(options: Pick<AdminServerOptions, 'store' | 'invites' | 'origin' | 'appUrl' | 'now'>, person: { name: string; email: string }): Promise<void> {
  if (!options.invites) throw new Error('invite delivery is not configured')
  const now = options.now ?? Date.now
  const email = person.email.trim().toLowerCase()
  const { staff, issued, created } = await options.store.transaction(async (tx) => {
    const owners = (await tx.entries('staff')).map(([, s]) => s).filter((s) => s.role === 'owner' && s.active)
    if (owners.some((s) => !s.invited)) throw new ApiError('conflict')
    const existing = owners.find((s) => s.email === email)
    const staff = existing ?? (await createInvited(tx, person.name.trim(), email, 'owner'))
    await audit(tx, now(), staff, 'staff.add', staff.id, 'first owner, invited by the operator', 'ok')
    return { staff, issued: await issueInvite(tx, staff.id, now()), created: !existing }
  })
  try {
    await sendInvite(options, staff, issued)
  } catch (error) {
    await options.store.transaction(async (tx) => {
      await tx.delete('invites', issued.key)
      if (created && (await tx.get('staff', staff.id))?.invited) await tx.delete('staff', staff.id)
    })
    throw error
  }
}

/** The invitation, if it is live and its owner is still waiting to activate. */
async function open(tx: StoreTx, key: string, now: number): Promise<{ invite: InviteRecord; staff: StaffRecord } | undefined> {
  const invite = await tx.get('invites', key)
  const staff = invite && (await tx.get('staff', invite.staffId))
  return invite && invite.expiresAt > now && staff?.active && staff.invited ? { invite, staff } : undefined
}

export async function accept({ options: { store, verifier }, body, ip, now }: Context): Promise<Response> {
  const inviteKey = digest(text(body, 'token').trim())
  const password = text(body, 'password')
  // Guesses at links count against the address; a real link hands the attempt back.
  const found = await store.transaction(async (tx) => {
    await reserve(tx, now(), ip)
    const found = await open(tx, inviteKey, now())
    if (found) await release(tx, ip)
    return found
  })
  if (!found) throw new ApiError('bad_invite')
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD || (await verifier.isWeakPassword(password))) throw new ApiError('weak_password')

  const passwordHash = await verifier.hashPassword(password)
  const secret = verifier.newTotpSecret()
  const totpSealed = await verifier.seal(secret)
  const enrollmentId = token()
  const email = await store.transaction(async (tx) => {
    const current = await open(tx, inviteKey, now())
    if (!current) return undefined
    // One live secret per invitation.
    await dropEnrollments(tx, current.staff.id)
    await tx.put('enrollments', digest(enrollmentId), {
      staffId: current.staff.id, inviteKey, passwordHash, totpSealed, expiresAt: now() + CHALLENGE_MS, tries: 0,
    })
    return current.staff.email
  })
  if (!email) throw new ApiError('bad_invite')
  return json({ enrollmentId, email, secret, expiresInSeconds: CHALLENGE_MS / 1000 })
}

export async function confirm({ options: { store, verifier }, body, ip, now }: Context): Promise<Response> {
  const key = digest(text(body, 'enrollmentId'))
  const code = text(body, 'code').trim()

  const pending = await store.transaction(async (tx) => {
    await reserve(tx, now(), ip)
    const row = await tx.get('enrollments', key)
    if (!row || row.expiresAt <= now() || row.tries >= MAX_CODE_TRIES || !(await open(tx, row.inviteKey, now()))) {
      await tx.delete('enrollments', key)
      return undefined
    }
    const counted = { ...row, tries: row.tries + 1 }
    await tx.put('enrollments', key, counted)
    return counted
  })
  if (!pending) throw new ApiError('expired')
  const step = await verifier.matchTotp(await verifier.open(pending.totpSealed), code, now())

  const outcome = await store.transaction(async (tx) => {
    const row = await tx.get('enrollments', key)
    const current = row && (await open(tx, row.inviteKey, now()))
    if (!row || !current) return 'expired'
    if (step === undefined) {
      if (pending.tries < MAX_CODE_TRIES) return 'bad_code'
      await tx.delete('enrollments', key)
      return 'expired'
    }
    await dropInvites(tx, current.staff.id)
    await release(tx, ip)
    const staff: StaffRecord = {
      ...current.staff, invited: false, passwordHash: row.passwordHash, totpSealed: row.totpSealed, totpStep: step, version: current.staff.version + 1,
    }
    await tx.put('staff', staff.id, staff)
    await audit(tx, now(), staff, 'staff.activate', staff.id, 'invitation accepted', 'ok')
    return 'ok'
  })
  if (outcome !== 'ok') throw new ApiError(outcome)
  return empty()
}

export async function cancel({ options: { store }, body }: Context): Promise<Response> {
  const key = digest(text(body, 'enrollmentId'))
  await store.transaction((tx) => tx.delete('enrollments', key))
  return empty()
}

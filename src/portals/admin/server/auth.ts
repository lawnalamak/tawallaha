/** Password, then authenticator code. Nothing opens between the two. */
import { ApiError, type LoginEvent } from '../../../../shared/contracts/admin/index.js'
import { authenticate, canSignIn, findByEmail, SESSION_MS, view } from './access.js'
import { clearedCookie, digest, empty, json, newId, readSessionCookie, sessionCookie, text, token } from './http.js'
import { forget, MINUTE, release, reserve } from './limits.js'
import type { AdminServerOptions, StoreTx } from './ports.js'

export const CHALLENGE_MS = 5 * MINUTE
export const MAX_PASSWORD = 1024

export interface Context { options: AdminServerOptions; request: Request; body: Record<string, unknown>; ip: string; now: () => number }

async function logLogin(tx: StoreTx, at: number, staffId: string, result: LoginEvent['result'], ip: string) {
  const id = newId('L')
  await tx.put('logins', id, { id, staffId, at, result, ip })
}

export async function login({ options: { store, verifier }, body, ip, now }: Context): Promise<Response> {
  const email = text(body, 'email').trim().toLowerCase()
  const password = text(body, 'password')
  if (email.length > 254) throw new ApiError('invalid')

  const { staff, attempt } = await store.transaction(async (tx) => {
    const attempt = await reserve(tx, now(), ip, email)
    const staff = await findByEmail(tx, email)
    return { staff: canSignIn(staff) ? staff : undefined, attempt }
  })
  // Outside the transaction: the hash is deliberately slow. The attempt is already counted.
  const correct = password.length <= MAX_PASSWORD && (await verifier.verifyPassword(password, staff?.passwordHash))

  const challengeId = token()
  const expiresAt = now() + CHALLENGE_MS
  const opened = await store.transaction(async (tx) => {
    const current = staff && (await tx.get('staff', staff.id))
    if (!correct || !canSignIn(current) || current.passwordHash !== staff!.passwordHash) {
      if (current) await logLogin(tx, now(), current.id, 'failed', ip)
      return false
    }
    await release(tx, ip, email)
    await tx.put('challenges', digest(challengeId), { staffId: current.id, expiresAt })
    return true
  })
  // One answer for unknown, disabled and wrong password, so accounts cannot be discovered.
  if (!opened) throw new ApiError(attempt.last ? 'locked' : 'bad_credentials')
  return json({ challengeId, expiresAt })
}

export async function verify({ options, request, body, ip, now }: Context): Promise<Response> {
  const { store, verifier } = options
  const key = digest(text(body, 'challengeId'))
  const code = text(body, 'code').trim()

  const pending = await store.transaction(async (tx) => {
    const challenge = await tx.get('challenges', key)
    const staff = challenge && (await tx.get('staff', challenge.staffId))
    if (!challenge || challenge.expiresAt <= now() || !canSignIn(staff)) {
      await tx.delete('challenges', key)
      return undefined
    }
    return { staff, attempt: await reserve(tx, now(), ip, staff.email) }
  })
  if (!pending) throw new ApiError('expired')
  const sealed = pending.staff.totpSealed
  const step = sealed ? await verifier.matchTotp(await verifier.open(sealed), code, now()) : undefined

  const value = token()
  const result = await store.transaction(async (tx) => {
    const challenge = await tx.get('challenges', key)
    const staff = challenge && (await tx.get('staff', challenge.staffId))
    if (!challenge || !canSignIn(staff) || staff.totpSealed !== sealed) return 'expired'
    // A step that was already used is a replay, however correct the digits are.
    if (step === undefined || step <= (staff.totpStep ?? -1)) {
      await logLogin(tx, now(), staff.id, 'mfa_failed', ip)
      if (pending.attempt.last) await tx.delete('challenges', key)
      return pending.attempt.last ? 'locked' : 'bad_code'
    }
    await tx.delete('challenges', key)
    await forget(tx, staff.email)
    await release(tx, ip)
    const signedIn = { ...staff, totpStep: step, lastLoginAt: now() }
    await tx.put('staff', staff.id, signedIn)
    // A new random cookie after the second factor: nothing chosen before it is carried over.
    const previous = readSessionCookie(request)
    if (previous) await tx.delete('sessions', digest(previous))
    const session = {
      id: newId('S'), staffId: staff.id, startedAt: now(), lastActiveAt: now(), expiresAt: now() + SESSION_MS,
      ip, device: (request.headers.get('user-agent') ?? '').slice(0, 120),
    }
    await tx.put('sessions', digest(value), session)
    await logLogin(tx, now(), staff.id, 'ok', ip)
    return (await authenticate(tx, value, now(), false))!
  })
  if (typeof result === 'string') throw new ApiError(result)
  return json(view(result, options), 200, { 'set-cookie': sessionCookie(value, SESSION_MS) })
}

export async function logout({ options: { store }, request }: Context): Promise<Response> {
  const value = readSessionCookie(request)
  if (value) await store.transaction((tx) => tx.delete('sessions', digest(value)))
  return empty({ 'set-cookie': clearedCookie() })
}

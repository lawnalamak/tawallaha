/**
 * The simulated email-code service. It keeps the rules the backend must keep. No message is ever
 * sent: the code stays in the preview's own storage so the screen can show it as a simulation.
 */
import {
  CODE_MINUTES,
  IDENTITY_MINUTES,
  MAX_ATTEMPTS,
  MAX_SENDS_PER_HOUR,
  RESEND_SECONDS,
  PartnerError,
  loginEmail,
  type EmailChallenge,
} from '../../../../../shared/contracts/partner'
import { iso, nextId } from './seed'
import type { SimState } from './types'

const MINUTE = 60_000

export const cleanEmail = (raw: string) => {
  const email = raw.trim().toLowerCase()
  if (!loginEmail.safeParse(email).success) throw new PartnerError('invalid', 'email')
  return email
}

const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')

/** Counts a message that a real service would send, refusing past the hourly limit. */
function countSend(state: SimState, email: string, now: number) {
  const recent = (state.sends[email] ?? []).filter((at) => at > now - 60 * MINUTE)
  if (recent.length >= MAX_SENDS_PER_HOUR) throw new PartnerError('rate_limited', 'send_limit')
  state.sends[email] = [...recent, now]
}

const issue = (now: number) => ({
  code: newCode(),
  attempts: 0,
  expiresAt: iso(now + CODE_MINUTES * MINUTE),
  resendAt: iso(now + RESEND_SECONDS * 1000),
})

const shown = (id: string, c: { expiresAt: string; resendAt: string }): EmailChallenge => ({
  challengeId: id,
  expiresAt: c.expiresAt,
  resendAt: c.resendAt,
})

/** `owner` is set when a signed-in person is linking an address, and empty for signing in. */
export function startChallenge(state: SimState, raw: string, owner: string, now: number) {
  const email = cleanEmail(raw)
  const mine = Object.entries(state.challenges).filter(([, c]) => c.email === email && c.owner === owner)
  // Asking again inside the wait returns the code already on its way.
  const waiting = mine.find(([, c]) => Date.parse(c.resendAt) > now)
  if (waiting) return shown(waiting[0], waiting[1])
  countSend(state, email, now)
  for (const [key] of mine) delete state.challenges[key]
  const id = nextId('ch')
  state.challenges[id] = { email, owner, ...issue(now) }
  return shown(id, state.challenges[id])
}

export function resendChallenge(state: SimState, id: string, now: number) {
  const c = state.challenges[id]
  if (!c) throw new PartnerError('expired', 'code_expired')
  if (Date.parse(c.resendAt) > now) throw new PartnerError('rate_limited', 'resend_wait')
  countSend(state, c.email, now)
  Object.assign(c, issue(now))
  return shown(id, c)
}

/** Consumes a correct code and returns the proven address. Wrong tries are counted in `state`. */
export function takeCode(state: SimState, id: string, code: string, owner: string, now: number) {
  const c = state.challenges[id]
  if (!c || c.owner !== owner || Date.parse(c.expiresAt) <= now)
    throw new PartnerError('expired', 'code_expired')
  if (c.attempts >= MAX_ATTEMPTS) throw new PartnerError('rate_limited', 'too_many_attempts')
  if (c.code !== code) {
    c.attempts++
    throw c.attempts >= MAX_ATTEMPTS
      ? new PartnerError('rate_limited', 'too_many_attempts')
      : new PartnerError('invalid', 'wrong_code')
  }
  delete state.challenges[id]
  return c.email
}

export const identityFor = (email: string, now: number) => ({
  email,
  expiresAt: iso(now + IDENTITY_MINUTES * MINUTE),
})

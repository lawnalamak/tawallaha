/** The email-code rules of AUTH_CONTRACT.md. Codes are stored hashed and never returned. */
import {
  CODE_MINUTES,
  MAX_ATTEMPTS,
  MAX_SENDS_PER_HOUR,
  RESEND_SECONDS,
  loginEmail,
  type EmailChallenge,
} from '../../shared/contracts/partner'
import { ApiError } from './errors'
import { SEND_WINDOW_MS } from './expiry'
import { hmac, randomCode, randomToken, sameText } from './secrets'
import type { Challenge, PartnerStore, Tx } from './store'

export type Mailer = {
  /** Resolves once the provider has accepted the message. */
  sendCode(message: { to: string; code: string; expiresAt: string }): Promise<void>
}

export type CodeContext = { store: PartnerStore; mailer: Mailer; now: () => number; secret: string }

const MINUTE = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

export function cleanEmail(raw: unknown) {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!loginEmail.safeParse(email).success) throw new ApiError(422, 'email')
  return email
}

const expired = () => new ApiError(410, 'code_expired')

const shown = (challengeId: string, c: Challenge): EmailChallenge => ({
  challengeId,
  expiresAt: c.expiresAt,
  resendAt: c.resendAt,
})

const codeHash = (ctx: CodeContext, id: string, code: string) => hmac(ctx.secret, `${id}:${code}`)

/** Counts a message about to be sent, refusing past the hourly limit. */
async function countSend(tx: Tx, email: string, now: number) {
  const recent = (await tx.sends(email)).filter((at) => at > now - SEND_WINDOW_MS)
  if (recent.length >= MAX_SENDS_PER_HOUR) throw new ApiError(429, 'send_limit')
  await tx.putSends(email, [...recent, now])
}

async function issue(ctx: CodeContext, tx: Tx, id: string, email: string, owner: string) {
  const now = ctx.now()
  await countSend(tx, email, now)
  const code = randomCode()
  const challenge: Challenge = {
    email,
    owner,
    codeHash: await codeHash(ctx, id, code),
    attempts: 0,
    expiresAt: iso(now + CODE_MINUTES * MINUTE),
    resendAt: iso(now + RESEND_SECONDS * 1000),
  }
  await tx.putChallenge(id, challenge)
  return { challenge, code }
}

/** Sends after the code is stored. A code that could not be sent is withdrawn. */
async function deliver(ctx: CodeContext, id: string, challenge: Challenge, code: string) {
  try {
    await ctx.mailer.sendCode({ to: challenge.email, code, expiresAt: challenge.expiresAt })
  } catch {
    await ctx.store.transaction((tx) => tx.deleteChallenge(id))
    throw new ApiError(503, 'unavailable')
  }
  return shown(id, challenge)
}

/** `begin` runs inside the transaction and names the owner, after checking who is asking. */
export async function startCode(ctx: CodeContext, raw: unknown, begin: (tx: Tx) => Promise<string>) {
  const made = await ctx.store.transaction(async (tx) => {
    const owner = await begin(tx)
    const email = cleanEmail(raw)
    const mine = await tx.challengesFor(email, owner)
    // Asking again inside the wait returns the code already on its way.
    const waiting = mine.find(([, c]) => Date.parse(c.resendAt) > ctx.now())
    if (waiting) return { id: waiting[0], challenge: waiting[1], code: null }
    for (const [id] of mine) await tx.deleteChallenge(id)
    const id = 'ch_' + randomToken()
    return { id, ...(await issue(ctx, tx, id, email, owner)) }
  })
  return made.code === null
    ? shown(made.id, made.challenge)
    : deliver(ctx, made.id, made.challenge, made.code)
}

export async function resendCode(
  ctx: CodeContext,
  id: string,
  /** Refuses a linking code asked for by anyone but the session that started it. */
  mayUse: (tx: Tx, owner: string) => Promise<boolean>,
) {
  const made = await ctx.store.transaction(async (tx) => {
    const current = await tx.challenge(id)
    if (!current || !(await mayUse(tx, current.owner))) throw expired()
    if (Date.parse(current.resendAt) > ctx.now()) throw new ApiError(429, 'resend_wait')
    return issue(ctx, tx, id, current.email, current.owner)
  })
  return deliver(ctx, id, made.challenge, made.code)
}

/**
 * Consumes a correct code and returns the proven address. A wrong try is returned rather than
 * thrown, so the transaction keeps the count.
 */
export async function takeCode(ctx: CodeContext, tx: Tx, id: string, code: unknown, owner: string) {
  const c = await tx.challenge(id)
  if (!c || c.owner !== owner || Date.parse(c.expiresAt) <= ctx.now()) return expired()
  const locked = new ApiError(429, 'too_many_attempts')
  if (c.attempts >= MAX_ATTEMPTS) return locked
  if (!sameText(c.codeHash, await codeHash(ctx, id, String(code)))) {
    await tx.putChallenge(id, { ...c, attempts: c.attempts + 1 })
    return c.attempts + 1 >= MAX_ATTEMPTS ? locked : new ApiError(422, 'wrong_code')
  }
  await tx.deleteChallenge(id)
  return c.email
}

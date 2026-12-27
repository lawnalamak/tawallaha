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
import { countSource } from './limits'
import { hmac, randomCode, randomToken, sameText } from './secrets'
import type { Challenge, PartnerStore, Tx } from './store'

export type Mailer = {
  /** Resolves once the provider has accepted the message. */
  sendCode(message: { to: string; code: string; expiresAt: string }): Promise<void>
}

export type CodeContext = { store: PartnerStore; mailer: Mailer; now: () => number; secret: string }

/** Who a code belongs to: a signed-in member (`owner`) or a signed-out browser. */
export type Asker = { owner: string; browser: string }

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

/** `source` is the keyed hash of where the request came from; see limits.ts. */
async function issue(
  ctx: CodeContext,
  tx: Tx,
  id: string,
  email: string,
  { owner, browser }: Asker,
  source: string,
) {
  const now = ctx.now()
  await countSource(tx, 'sends', source, now)
  await countSend(tx, email, now)
  const code = randomCode()
  const challenge: Challenge = {
    email,
    owner,
    browser,
    sent: false,
    codeHash: await codeHash(ctx, id, code),
    attempts: 0,
    expiresAt: iso(now + CODE_MINUTES * MINUTE),
    resendAt: iso(now + RESEND_SECONDS * 1000),
  }
  await tx.putChallenge(id, challenge)
  return { challenge, code }
}

/** Messages on their way, per store: the host builds the API anew for each request. */
const underway = new WeakMap<PartnerStore, Map<string, Promise<boolean>>>()

function sendingOf(store: PartnerStore) {
  let sending = underway.get(store)
  if (!sending) underway.set(store, (sending = new Map()))
  return sending
}

/**
 * Notes, while still inside the transaction that stored the code, that its message is on the way.
 * Returns what `deliver` calls with the outcome, so anyone waiting on the same code learns it.
 */
function announce(ctx: CodeContext, id: string) {
  const sending = sendingOf(ctx.store)
  let done!: (ok: boolean) => void
  const outcome = new Promise<boolean>((resolve) => (done = resolve))
  sending.set(id, outcome)
  return (ok: boolean) => {
    if (sending.get(id) === outcome) sending.delete(id)
    done(ok)
  }
}

/**
 * Sends after the code is stored. A code that could not be sent is withdrawn. A delivery touches
 * only the code it carried: a resend may have replaced it while the provider was slow.
 */
async function deliver(
  ctx: CodeContext,
  id: string,
  challenge: Challenge,
  code: string,
  settle: (ok: boolean) => void,
) {
  const carried = async (tx: Tx) => {
    const current = await tx.challenge(id)
    return current?.codeHash === challenge.codeHash ? current : null
  }
  let ok = false
  try {
    try {
      await ctx.mailer.sendCode({ to: challenge.email, code, expiresAt: challenge.expiresAt })
    } catch {
      await ctx.store.transaction(async (tx) => {
        if (await carried(tx)) await tx.deleteChallenge(id)
      })
      throw new ApiError(503, 'unavailable')
    }
    await ctx.store.transaction(async (tx) => {
      const current = await carried(tx)
      if (current) await tx.putChallenge(id, { ...current, sent: true })
    })
    ok = true
    return shown(id, challenge)
  } finally {
    settle(ok)
  }
}

/** `begin` runs inside the transaction and names who is asking, after checking it. */
export async function startCode(
  ctx: CodeContext,
  raw: unknown,
  source: string,
  begin: (tx: Tx) => Promise<Asker>,
) {
  const sending = sendingOf(ctx.store)
  const made = await ctx.store.transaction(async (tx) => {
    const asker = await begin(tx)
    const email = cleanEmail(raw)
    const mine = await tx.challengeOf(email, asker.owner, asker.browser)
    if (mine) {
      const [id, challenge] = mine
      // Asking again inside the wait returns the code already sent, or on its way.
      if (Date.parse(challenge.resendAt) > ctx.now() && (challenge.sent || sending.has(id)))
        return { id, challenge, code: null, outcome: sending.get(id) }
      await tx.deleteChallenge(id)
    }
    const id = 'ch_' + randomToken()
    const issued = await issue(ctx, tx, id, email, asker, source)
    return { id, ...issued, settle: announce(ctx, id) }
  })
  if (made.code !== null) return deliver(ctx, made.id, made.challenge, made.code, made.settle!)
  if (made.outcome && !(await made.outcome)) throw new ApiError(503, 'unavailable')
  return shown(made.id, made.challenge)
}

export async function resendCode(
  ctx: CodeContext,
  id: string,
  source: string,
  /** Refuses a code asked for by anyone but the browser or session that started it. */
  mayUse: (tx: Tx, challenge: Challenge) => Promise<boolean>,
) {
  const made = await ctx.store.transaction(async (tx) => {
    const current = await tx.challenge(id)
    if (!current || !(await mayUse(tx, current))) throw expired()
    if (Date.parse(current.resendAt) > ctx.now()) throw new ApiError(429, 'resend_wait')
    const issued = await issue(ctx, tx, id, current.email, current, source)
    return { ...issued, settle: announce(ctx, id) }
  })
  return deliver(ctx, id, made.challenge, made.code, made.settle)
}

/**
 * Checks a code and returns the proven address, using the code up unless `keep`. A wrong try is
 * returned rather than thrown, so the transaction keeps the count.
 */
export async function takeCode(
  ctx: CodeContext,
  tx: Tx,
  id: string,
  code: unknown,
  by: Asker,
  { keep = false } = {},
) {
  const c = await tx.challenge(id)
  if (!c || c.owner !== by.owner || c.browser !== by.browser || Date.parse(c.expiresAt) <= ctx.now())
    return expired()
  const locked = new ApiError(429, 'too_many_attempts')
  if (c.attempts >= MAX_ATTEMPTS) return locked
  if (!sameText(c.codeHash, await codeHash(ctx, id, String(code)))) {
    await tx.putChallenge(id, { ...c, attempts: c.attempts + 1 })
    return c.attempts + 1 >= MAX_ATTEMPTS ? locked : new ApiError(422, 'wrong_code')
  }
  if (!keep) await tx.deleteChallenge(id)
  return c.email
}

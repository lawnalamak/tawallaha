// The one-time proof of a partner's phone, for the portal host (`partnerRequests` only).
// The host starts it for one browser, the phone's owner sends the ready message on WhatsApp, and the
// link that comes back claims it once, from that browser. The link alone or the browser alone gives
// nothing, so neither a forwarded link nor a sign-in started by someone else opens an account.
//
// `code/send` and `code/verify` are the second way in (TA-PARTNER-18, closed unless partner-otp.ts is
// switched on): Tawallaha sends the number a six-digit code, and the browser that asked types it.
import { z } from 'zod'
import * as accounts from './accounts.js'
import { chatLink, number as sender } from './market.js'
import { token } from './network.js'
import * as otp from './partner-otp.js'
import { minute } from './tasks.js'
import type { Environment } from './worker.js'

/**
 * What the portal's `phone/start` answered the browser: a digest of that browser's own secret, which
 * never reaches here. Safe to hold, since on its own it opens nothing.
 */
const state = z.string().regex(/^[a-f0-9]{64}$/)
const phone = z
  .string()
  .regex(/^[1-9]\d{7,14}$/)
  .refine((v) => v !== '966530999475')
/** Opaque to us: what the host counts attempts by, such as a digest of the client address. */
const source = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const challengeId = z.string().regex(/^[\w-]{16,128}$/)
const inputs = {
  start: z.strictObject({ state, phone, source }),
  claim: z.strictObject({ state, proof: z.string().regex(/^[a-f0-9]{64}$/) }),
  'code/status': z.strictObject({ state, phone, challengeId }),
  'code/send': z.strictObject({
    state,
    phone,
    source,
    consent: z.boolean().optional(),
    challengeId: challengeId.optional(),
  }),
  'code/verify': z.strictObject({
    state,
    challengeId,
    code: z.string().regex(/^\d{6}$/),
    register: z
      .strictObject({
        type: z.enum(['individual', 'establishment', 'company']),
        name: z.string().max(80),
        city: z.string().max(80),
        service: z.string().max(80),
      })
      .optional(),
  }),
}
/** A refusal of the code contract means nothing was sent or opened. */
const REFUSALS = {
  invalid: 422,
  consent_required: 422,
  wrong_code: 422,
  disabled: 403,
  other_browser: 403,
  expired: 410,
  resend_wait: 429,
  send_limit: 429,
  rate_limited: 429,
  too_many_attempts: 429,
} as const
const json = (status: number, value: unknown) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })

const refuse = (error: keyof typeof REFUSALS) => json(REFUSALS[error], { error })

async function sendRoute(body: unknown, env: Environment) {
  const input = inputs['code/send'].safeParse(body)
  if (!input.success) return refuse('invalid')
  if (!input.data.consent) return refuse('consent_required')
  if (!otp.otpOn(env)) return refuse('disabled')
  const { state, phone, source, challengeId } = input.data
  const result = await otp.send(env, {
    state,
    phone,
    source: 'portal/' + source,
    replace: challengeId,
  })
  if ('refused' in result) return refuse(result.refused)
  // No refusal and no acceptance: the portal tells it as unknown.
  if ('unconfirmed' in result) return json(503, { error: 'unconfirmed' })
  const { id, expires, resendAt } = result.sent
  return json(200, {
    accepted: true,
    challengeId: id,
    from: sender,
    expiresAt: expires,
    resendAt,
  })
}

async function verifyRoute(body: unknown, env: Environment) {
  const input = inputs['code/verify'].safeParse(body)
  if (!input.success) return refuse('invalid')
  if (!otp.otpOn(env)) return refuse('disabled')
  const { state, challengeId, code, register } = input.data
  // Checked before the code is spent, so a form to correct costs no new message.
  const business = register && accounts.details(new URLSearchParams(register))
  if (register && !business) return refuse('invalid')
  const pending = await otp.check(env, state, code, challengeId)
  if ('error' in pending) return refuse(pending.error)
  const found = await otp.verified(env, pending, {
    register: business && { ...business, type: register!.type },
  })
  if (!found.ok) return refuse('expired')
  const { account, existing } = (await found.json()) as Pick<accounts.Proof, 'account'> & {
    existing: boolean
  }
  return json(200, {
    phone: pending.phone,
    account,
    // A new reference for the portal: the code itself goes no further.
    proof: { id: token() + token(), state, expiresAt: pending.expires },
    existing,
  })
}

export async function phoneRoute(route: keyof typeof inputs, body: unknown, env: Environment) {
  if (route === 'code/status') {
    const input = inputs['code/status'].safeParse(body)
    if (!input.success || !otp.otpOn(env)) return refuse('invalid')
    const { state, phone, challengeId } = input.data
    const chat = accounts.chatOf(env, phone)
    const ticket = await accounts.sha256(state + '/' + challengeId)
    return env.CHATS.get(env.CHATS.idFromString(chat)).fetch(
      new Request('https://chat.internal/otp-status', { method: 'POST', body: ticket }),
    )
  }
  if (route === 'code/send') return sendRoute(body, env)
  if (route === 'code/verify') return verifyRoute(body, env)
  if (route === 'start') {
    const input = inputs.start.safeParse(body)
    if (!input.success) return json(422, { error: 'invalid' })
    const { state, phone, source } = input.data
    const chat = String(env.CHATS.idFromName(env.WABA_ID + '/' + env.PHONE_ID + '/' + phone))
    const expiresAt = Date.now() + 10 * minute
    // The answer is the same whether or not the number has an account.
    const code = await accounts.stage(
      env,
      { portal: state, chat, expires: expiresAt },
      'portal/' + source,
    )
    if (!code) return json(429, { error: 'rate_limited' })
    return json(200, { link: chatLink('دخول شريك ' + code), expiresAt })
  }
  const input = inputs.claim.safeParse(body)
  if (!input.success) return json(422, { error: 'invalid' })
  const proven = await accounts.redeem(env, input.data.proof, input.data.state)
  if (!proven) return json(410, { error: 'expired' })
  return 'error' in proven ? json(403, proven) : json(200, proven)
}

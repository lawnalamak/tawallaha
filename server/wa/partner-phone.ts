// The one-time proof of a partner's phone, for the portal host (`partnerRequests` only).
// The host starts it for one browser, the phone's owner sends the ready message on WhatsApp, and the
// link that comes back claims it once, from that browser. The link alone or the browser alone gives
// nothing, so neither a forwarded link nor a sign-in started by someone else opens an account.
import { z } from 'zod'
import * as accounts from './accounts.js'
import { chatLink } from './market.js'
import { minute } from './tasks.js'
import type { Environment } from './worker.js'

/**
 * What the portal's `phone/start` answered the browser: a digest of that browser's own secret, which
 * never reaches here. Safe to hold, since on its own it opens nothing.
 */
const state = z.string().regex(/^[a-f0-9]{64}$/)
const inputs = {
  start: z.strictObject({
    state,
    phone: z
      .string()
      .regex(/^[1-9]\d{7,14}$/)
      .refine((v) => v !== '966530999475'),
    /** Opaque to us: what the host counts attempts by, such as a digest of the client address. */
    source: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  }),
  claim: z.strictObject({ state, proof: z.string().regex(/^[a-f0-9]{64}$/) }),
}
const json = (status: number, value: unknown) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })

export async function phoneRoute(route: keyof typeof inputs, body: unknown, env: Environment) {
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

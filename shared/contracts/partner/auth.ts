/**
 * Email sign-in with a one-time code. A verified email proves who the person is, and nothing more:
 * it neither creates a partner nor approves one (see `verification` in business.ts).
 */
import { z } from 'zod'
import { accountType } from './business'
import { id, isoTime, text } from './common'

export const CODE_LENGTH = 6
export const CODE_MINUTES = 10
export const RESEND_SECONDS = 60
/** Wrong tries before a code is dead. */
export const MAX_ATTEMPTS = 5
/** Codes sent to one address in an hour. */
export const MAX_SENDS_PER_HOUR = 5
/** How long a verified email may be used to finish registering. */
export const IDENTITY_MINUTES = 15

export const loginEmail = z.email().max(120)

export const emailStart = z.strictObject({ email: loginEmail })
export const emailResend = z.strictObject({ challengeId: id })
export const emailVerify = z.strictObject({
  challengeId: id,
  code: z.string().regex(/^\d{6}$/),
})

/** The answer is the same whether or not the address belongs to anyone. It never holds the code. */
export const emailChallenge = z.strictObject({
  challengeId: id,
  expiresAt: isoTime,
  resendAt: isoTime,
})
export type EmailChallenge = z.infer<typeof emailChallenge>

export const emailResult = z.discriminatedUnion('outcome', [
  /** The address is linked to a partner member: a session cookie was set. */
  z.strictObject({ outcome: z.literal('signed_in') }),
  /** Identity proven, no partner linked. Nothing was created. */
  z.strictObject({
    outcome: z.literal('no_partner'),
    /** The address is typed as an unverified contact on an existing partner: do not create another. */
    possibleDuplicate: z.boolean(),
  }),
])
export type EmailResult = z.infer<typeof emailResult>

/** No email or phone: the server takes the address from the verified identity only. */
export const emailSignup = z.strictObject({
  type: accountType,
  name: text(32, 2),
  city: text(32, 2),
  service: text(32, 2),
  /** Agreed to keeping these details for the account. */
  consent: z.literal(true),
  /** The sign-in code that proved the address this screen names. A reference, not a secret. */
  challengeId: id,
})
export type EmailSignup = z.infer<typeof emailSignup>

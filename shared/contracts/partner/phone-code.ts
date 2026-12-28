/**
 * Proposed contract with the WhatsApp side (TA-23) for a one-time code Tawallaha sends to a
 * partner's number, over the same Service Binding as phone.ts. The partner sends no message.
 *
 *   POST https://wa.internal/v1/partner/phone/code/send    phoneCodeSend   -> phoneCodeSent
 *   POST https://wa.internal/v1/partner/phone/code/verify  phoneCodeVerify -> phoneCodeProof
 *
 * The WhatsApp side makes, stores, sends and checks the code; the portal never sees one it did not
 * receive from the person typing it. `state` is the digest of the browser's flow cookie, and a code
 * is checked only for the state it was sent for.
 *
 * Refusals are 4xx `{ error }` and mean that nothing was sent: `invalid`, `consent_required`,
 * `disabled`, `no_whatsapp`, `resend_wait`, `send_limit`, `rate_limited`, `other_browser`,
 * `expired`, `wrong_code`, `too_many_attempts`. Anything else is an unknown outcome.
 *
 * Nothing implements this yet. A host turns it on with `bindingPhone(binding, { codes: true })`.
 */
import { z } from 'zod'
import type { AccountType } from './business'
import { phoneHandoff } from './phone'
import { TAWALLAHA_NUMBER } from './registration'

export type PhoneCodeSend = {
  state: string
  /** International digits, no plus. */
  phone: string
  /** A keyed digest of where the request came from, for WhatsApp's own limit. */
  source: string
  /** The person ticked the box asking Tawallaha to send this code on WhatsApp. */
  consent: true
  /** Present to replace the code of a challenge after its `resendAt`. */
  challengeId?: string
}

/**
 * Answered only once WhatsApp accepted the message for delivery. Asked again with the same state
 * and phone before `resendAt`, it answers the same challenge and sends nothing.
 */
export const phoneCodeSent = z.strictObject({
  accepted: z.literal(true),
  challengeId: z.string().regex(/^[\w-]{16,128}$/),
  /**
   * The number the message was sent from: always Tawallaha's own, in digits. Any other value, or
   * none, is outside the contract, and the portal does not say the code went.
   */
  from: z.literal(TAWALLAHA_NUMBER),
  expiresAt: z.number().int().positive(),
  resendAt: z.number().int().positive(),
})
export type PhoneCodeSent = z.infer<typeof phoneCodeSent>

export type PhoneCodeVerify = {
  state: string
  challengeId: string
  code: string
  /**
   * The registration form. The WhatsApp side records it when it holds nothing for the number,
   * and changes nothing when it does.
   */
  register?: { type: AccountType; name: string; city: string; service: string }
}

/**
 * The same hand-over as a claimed link (phone.ts). `existing` says the number already had an
 * account before this call. With `register`, `account` must be present.
 */
export const phoneCodeProof = phoneHandoff.extend({ existing: z.boolean() })
export type PhoneCodeProof = z.infer<typeof phoneCodeProof>

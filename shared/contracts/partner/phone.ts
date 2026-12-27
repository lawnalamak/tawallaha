/**
 * Private contract between the partner portal and the WhatsApp side for signing in by phone
 * (intelligence-engine, TA-18), over the same Service Binding as whatsapp.ts.
 *
 *   POST https://wa.internal/v1/partner/phone/start  { state, phone, source }  -> phoneStarted
 *   POST https://wa.internal/v1/partner/phone/claim  { state, proof }          -> phoneHandoff
 *
 * `state` is a digest of a secret only the signing-in browser holds (its flow cookie). WhatsApp
 * sends the number's owner a link to `/partner/v1/phone/return?proof=…`; the proof is claimed once,
 * and only with the state of the browser that started. Refusals: `invalid`, `rate_limited`,
 * `other_browser` (the proof stays unspent) and `expired`. Anything else is an unknown outcome.
 */
import { z } from 'zod'
import { accountType } from './business'

export type PhoneStart = {
  state: string
  /** International digits, no plus. */
  phone: string
  /** A keyed digest of where the request came from, for WhatsApp's own limit. */
  source: string
}
export type PhoneClaim = { state: string; proof: string }

export const phoneStarted = z.strictObject({
  /** Opens WhatsApp with the message to send. Nothing but WhatsApp is ever opened from here. */
  link: z.string().regex(/^https:\/\/wa\.me\/\d{8,15}\?text=[^\s"<>]+$/),
  expiresAt: z.number().int().positive(),
})
export type PhoneStarted = z.infer<typeof phoneStarted>

/** A proven number, in the shape the portal's verified-phone door takes. */
export const phoneHandoff = z.strictObject({
  phone: z.string().max(40),
  /** What the WhatsApp side holds about the partner; absent when it holds nothing. */
  account: z
    .strictObject({
      name: z.string(),
      city: z.string(),
      service: z.string(),
      receiving: z.boolean(),
      consentedAt: z.string().nullable(),
      /** Held only when the partner registered with a code (phone-code.ts). */
      type: accountType.optional(),
    })
    .optional(),
  proof: z.strictObject({
    /** Unguessable, one per verification. */
    id: z.string().min(32).max(200),
    state: z.string().regex(/^[0-9a-f]{64}$/),
    expiresAt: z.number().int().positive(),
  }),
})
export type PhoneHandoff = z.infer<typeof phoneHandoff>

/** Why a return from WhatsApp opened nothing, as the portal's address says it. */
export const PHONE_RETURNS = [
  'other_browser',
  'proof_expired',
  'proof_used',
  'no_partner',
  'invalid',
  'member_disabled',
  'unavailable',
] as const
export type PhoneReturn = (typeof PHONE_RETURNS)[number]

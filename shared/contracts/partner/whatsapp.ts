/**
 * Proposed contract between the partner portal and the WhatsApp record of requests and offers,
 * spoken over a private Service Binding. The WhatsApp side does not implement it yet.
 *
 *   POST https://wa.internal/v1/list    { partner }               -> waList
 *   POST https://wa.internal/v1/get     { partner, id }           -> waOne
 *   POST https://wa.internal/v1/apply   waApply                   -> waApplied
 *
 * `partner` comes from the portal session alone. The answer carries only that partner's own
 * invitation: no customer phone, name, budget or location, and nothing about other providers.
 * A refusal is a 4xx with { error: one of WA_REFUSALS }. Anything else means the outcome is unknown.
 */
import { z } from 'zod'
import { CURRENCIES } from './common'

export type WaPartner = { businessId: string; whatsapp: string }

export const waOffer = z.strictObject({
  /** The portal's idempotency key this offer was written under; null if it came from WhatsApp. */
  key: z.string().max(200).nullable(),
  kind: z.enum(['total', 'visit']),
  price: z.number().positive(),
  currency: z.enum(CURRENCIES),
  /** The appointment exactly as the record keeps it: free text, not a date. */
  slot: z.string().min(1).max(60),
  sentAt: z.number().int().positive().optional(),
  previousPrice: z.number().positive().optional(),
  withdrawn: z.boolean(),
})

export const waStage = z.enum([
  'review',
  'waiting',
  'confirmed',
  'working',
  'reported',
  'complete',
  'disputed',
])

export const waRequest = z.strictObject({
  /** Opaque and stable. Never a token, nonce, ticket or phone number. */
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  /** The code the partner already sees in the WhatsApp invitation. */
  code: z.string().regex(/^[a-f0-9]{8}$/),
  receivedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  language: z.string().max(8),
  summary: z.string().max(4000),
  /** A discount was asked for and this partner has not revised yet. */
  discountRequested: z.boolean(),
  offer: waOffer.nullable(),
  /** The customer's stage with this partner; null unless this partner's offer was chosen. */
  stage: waStage.nullable(),
  /** The request went elsewhere. It does not say to whom. */
  closed: z.boolean(),
})
export type WaRequest = z.infer<typeof waRequest>

export const waList = z.strictObject({ requests: z.array(waRequest).max(100) })
export const waOne = z.strictObject({ request: waRequest })
export const waApplied = z.strictObject({
  /** `replayed` means this key had been written before; nothing was written now. */
  outcome: z.enum(['applied', 'replayed']),
  request: waRequest,
})

export type WaApply = {
  partner: WaPartner
  id: string
  /** At most one write per invitation and key. The same key with other content is a `conflict`. */
  key: string
  command: 'send_offer' | 'revise_offer'
  /** The partner agreed to share this quote with the requester only (the WhatsApp form's `agree`). */
  consent: true
  offer: {
    kind: 'total' | 'visit'
    price: number
    currency: (typeof CURRENCIES)[number]
    /** The record stores the one matching the request's language. */
    slot: { ar: string; en: string }
    /** The record cannot end an offer early: refuse with `validity_too_short` if before expiresAt. */
    validUntil: number
  }
}

export const WA_REFUSALS = [
  'not_found',
  'forbidden',
  'conflict',
  /** The invitation already has an offer that this write may not replace. */
  'existing_offer',
  'expired',
  'invalid',
  'validity_too_short',
  'rate_limited',
] as const
export type WaRefusal = (typeof WA_REFUSALS)[number]

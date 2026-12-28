/**
 * Proposed private contract between the partner portal and the switchboard, for requests linked
 * to a partner by the partner's own id. No switchboard exists yet; the portal uses this only when
 * a host gives it that source, over a private Service Binding.
 *
 *   POST https://switchboard.internal/v1/requests/list    { partner }        -> switchboardList
 *   POST https://switchboard.internal/v1/requests/get     { partner, id }    -> switchboardOne
 *   POST https://switchboard.internal/v1/requests/apply   SwitchboardApply   -> switchboardApplied
 *
 * `partner.partnerId` is the id the original partner registry gave a partner who proved an email
 * address (registry.ts). It is random: not a number, and derived from none. The portal takes it from
 * its own record of the signed-in partner, never from the browser.
 *
 * The switchboard decides which request goes to which partner, and only it speaks to either side.
 * It must:
 *  - link a request only to a partner who agreed to receive requests (registering is not that);
 *  - answer with that partner's own requests and offer, each naming the partnerId asked about;
 *  - send no number, name or address of anyone, no budget, and nothing about other providers;
 *  - apply a key at most once per partner and request: the same key and content again is
 *    `replayed`, even after the request was cancelled; the same key with other content is `conflict`;
 *  - hold at most one standing offer per partner and request (`existing_offer`). A first offer may
 *    follow a withdrawn one;
 *  - refuse every new write on a cancelled request (`cancelled`) and on one that went elsewhere
 *    (`conflict`), and keep listing both until the request's own deadline.
 * A refusal is a 4xx with { error: one of SWITCHBOARD_REFUSALS }. Anything else means the outcome
 * is unknown, and the same key will be sent again.
 */
import { z } from 'zod'
import { CURRENCIES, id } from './common'
import { registryPartner } from './registry'

export type SwitchboardPartner = { partnerId: string }

const time = z.number().int().positive()
const kind = z.enum(['total', 'visit'])

export const switchboardOffer = z.strictObject({
  /** The portal's idempotency key; null for an offer the switchboard took some other way. */
  key: z.string().max(200).nullable(),
  kind,
  price: z.number().positive(),
  currency: z.enum(CURRENCIES),
  /** Null when the switchboard does not have it, never a guess. */
  startsAt: time.nullable(),
  validUntil: time.nullable(),
  sentAt: time.nullable(),
  previousPrice: z.number().positive().optional(),
  withdrawn: z.boolean(),
})

export const switchboardRequest = z.strictObject({
  /** Opaque and stable. */
  id,
  /** Whose this is. The portal shows nothing from an answer that names anyone else. */
  partnerId: registryPartner.shape.id,
  /** What the partner may quote back to the switchboard. */
  reference: z.string().regex(/^[A-Za-z0-9-]{1,16}$/),
  receivedAt: time,
  expiresAt: time,
  language: z.string().max(8),
  /** The words the customer agreed to share. */
  summary: z.string().max(4000),
  /** `closed`: it went elsewhere, without saying to whom. */
  status: z.enum(['open', 'cancelled', 'closed']),
  discountRequested: z.boolean(),
  offer: switchboardOffer.nullable(),
  /** Sent only when asked for: 0 before any offer, one more with each write that lands. */
  offerRevision: z.number().int().min(0).optional(),
})
export type SwitchboardRequest = z.infer<typeof switchboardRequest>

export const switchboardList = z.strictObject({
  requests: z.array(switchboardRequest).max(100),
  /**
   * False while the switchboard has not turned receiving on for this partner, so the portal can say
   * so instead of "no requests". Absent means it does not say.
   */
  active: z.boolean().optional(),
})
export const switchboardOne = z.strictObject({ request: switchboardRequest })
export const switchboardApplied = z.strictObject({
  outcome: z.enum(['applied', 'replayed']),
  request: switchboardRequest,
})

export type SwitchboardApply = {
  partner: SwitchboardPartner
  id: string
  key: string
  includeOfferRevision?: true
  /** The count on the sender's screen: nothing is written unless it still stands. */
  expectedOfferRevision?: number
} & (
  | {
      command: 'send_offer' | 'revise_offer'
      /** The partner agreed to share this quote with the requester only. */
      consent: true
      offer: {
        kind: z.infer<typeof kind>
        price: number
        currency: (typeof CURRENCIES)[number]
        startsAt: number
        validUntil: number
      }
    }
  /** `reason` is the partner's note for the switchboard. It is not passed on to the customer. */
  | { command: 'withdraw_offer'; reason: string }
)

export const SWITCHBOARD_REFUSALS = [
  'not_found',
  'forbidden',
  'conflict',
  'existing_offer',
  'cancelled',
  'expired',
  'invalid',
  'rate_limited',
  'offer_changed',
] as const
export type SwitchboardRefusal = (typeof SWITCHBOARD_REFUSALS)[number]

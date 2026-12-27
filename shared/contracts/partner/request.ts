import { z } from 'zod'
import { amount, attachment, currency, id, isoTime, text } from './common'

export const REQUEST_STATES = [
  'new',
  'open',
  'offered',
  'negotiating',
  'awaiting_approval',
  'scheduled',
  'in_progress',
  'awaiting_customer',
  'disputed',
  'completed',
  'cancelled',
  'declined',
  'expired',
  'closed',
] as const
export const requestState = z.enum(REQUEST_STATES)
export type RequestState = z.infer<typeof requestState>

export const offerInput = z.strictObject({
  form: z.enum(['quick', 'detailed']),
  kind: z.enum(['total', 'visit']),
  price: amount.positive(),
  currency,
  extras: z.array(z.strictObject({ label: text(60), amount: amount.positive() })).max(8),
  /** Proposed start, ISO time. */
  startsAt: isoTime,
  durationMinutes: z
    .number()
    .int()
    .min(15)
    .max(60 * 24 * 60),
  terms: z.string().trim().max(500),
  warranty: z.string().trim().max(200),
  validUntil: isoTime,
  note: z.string().trim().max(300),
  attachments: z.array(attachment).max(4),
})
export type OfferInput = z.infer<typeof offerInput>

/**
 * A stored offer. A record that does not keep the start, duration or validity says null there,
 * never a guess; `slot` is then the appointment as it was written.
 */
export const offer = offerInput.extend({
  startsAt: isoTime.nullable(),
  durationMinutes: offerInput.shape.durationMinutes.nullable(),
  validUntil: isoTime.nullable(),
  slot: z.string().max(60).optional(),
  id,
  revision: z.number().int().positive(),
  state: z.enum(['active', 'superseded', 'withdrawn', 'expired', 'accepted', 'not_selected']),
  sentAt: isoTime.nullable(),
})
export type Offer = z.infer<typeof offer>

export const event = z.strictObject({
  id,
  at: isoTime,
  by: z.enum(['customer', 'partner', 'system']),
  type: z.enum([
    'received',
    'viewed',
    'offer_sent',
    'offer_revised',
    'offer_withdrawn',
    'offer_expired',
    'discount_requested',
    'discount_declined',
    'clarification_asked',
    'clarification_answered',
    'declined',
    'selected',
    'appointment_confirmed',
    'appointment_declined',
    'reschedule_proposed',
    'rescheduled',
    'reschedule_rejected',
    'started',
    'note',
    'proof',
    'reported_done',
    'completed',
    'disputed',
    'complaint_reply',
    'rated',
    'cancelled',
    'expired',
    'closed',
  ]),
  /** Free text already safe to show this partner. */
  text: z.string().max(600),
})
export type RequestEvent = z.infer<typeof event>

/**
 * What a partner may know about a request. Deliberately has no customer name, phone or exact
 * location unless the customer consented, and no information about other providers.
 */
export const partnerRequest = z.strictObject({
  id,
  reference: text(20),
  title: text(120),
  need: text(2000),
  category: z.string().max(60),
  details: z.array(z.strictObject({ label: text(40), value: text(200) })).max(20),
  /** An empty city or district means the record does not say. */
  area: z.strictObject({ city: z.string().max(60), district: z.string().max(60) }),
  wantedAt: z.string().max(80),
  attachments: z.array(attachment).max(8),
  contact: z.strictObject({ phone: text(20), sharedAt: isoTime }).nullable(),
  exactLocation: z.strictObject({ label: text(200), sharedAt: isoTime }).nullable(),
  branchId: id.nullable(),
  state: requestState,
  receivedAt: isoTime,
  updatedAt: isoTime,
  respondBy: isoTime,
  offers: z.array(offer),
  /** The record's count of changes to this partner's offer. Absent when the record keeps none. */
  offerRevision: z.number().int().min(0).optional(),
  discountRequest: z
    .strictObject({ at: isoTime.nullable(), message: z.string().max(300), answered: z.boolean() })
    .nullable(),
  appointment: z
    .strictObject({
      startsAt: isoTime,
      durationMinutes: z.number().int().positive(),
      proposedStartsAt: isoTime.nullable(),
    })
    .nullable(),
  proofs: z.array(attachment),
  rating: z
    .strictObject({ stars: z.number().int().min(1).max(5), comment: z.string().max(300) })
    .nullable(),
  events: z.array(event),
})
export type PartnerRequest = z.infer<typeof partnerRequest>

export const BUCKETS = [
  'all',
  'new',
  'awaiting_reply',
  'offers',
  'negotiating',
  'awaiting_approval',
  'appointments',
  'in_progress',
  'awaiting_customer',
  'completed',
  'cancelled',
  'expired',
  'late',
] as const
export type Bucket = (typeof BUCKETS)[number]

export const SORTS = ['deadline', 'newest', 'updated', 'appointment'] as const
export type Sort = (typeof SORTS)[number]

export const listQuery = z.strictObject({
  bucket: z.enum(BUCKETS),
  search: z.string().max(80),
  sort: z.enum(SORTS),
  city: z.string().max(60),
  branchId: z.string().max(80),
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().min(0),
})
export type ListQuery = z.infer<typeof listQuery>

/**
 * Why nothing can arrive: no source is connected for this account (`off`), or the source says
 * receiving is not turned on for it (`inactive`). Absent when there is nothing to say.
 */
export const intake = z.enum(['off', 'inactive'])
export type Intake = z.infer<typeof intake>

export const listResult = z.strictObject({
  intake: intake.optional(),
  items: z.array(partnerRequest),
  total: z.number().int().nonnegative(),
  counts: z.record(z.enum(BUCKETS), z.number().int().nonnegative()),
  cities: z.array(z.string()),
})
export type ListResult = z.infer<typeof listResult>

const note = z.string().trim().max(300)
export const requestCommand = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('view') }),
  z.strictObject({ type: z.literal('send_offer'), offer: offerInput }),
  z.strictObject({ type: z.literal('revise_offer'), offer: offerInput }),
  z.strictObject({ type: z.literal('withdraw_offer'), reason: note }),
  z.strictObject({ type: z.literal('decline'), reason: note }),
  z.strictObject({ type: z.literal('ask_clarification'), question: text(300, 5) }),
  z.strictObject({ type: z.literal('decline_discount'), message: note }),
  z.strictObject({ type: z.literal('confirm_appointment') }),
  z.strictObject({ type: z.literal('decline_appointment'), reason: note }),
  z.strictObject({ type: z.literal('propose_reschedule'), startsAt: isoTime, reason: text(300, 3) }),
  z.strictObject({ type: z.literal('start') }),
  z.strictObject({ type: z.literal('add_note'), text: text(300) }),
  z.strictObject({ type: z.literal('add_proof'), files: z.array(attachment).min(1).max(4) }),
  z.strictObject({ type: z.literal('report_done'), summary: note }),
  z.strictObject({ type: z.literal('reply_complaint'), message: text(300, 3) }),
])
export type RequestCommand = z.infer<typeof requestCommand>

export const dashboard = z.strictObject({
  intake: intake.optional(),
  counts: z.record(z.enum(BUCKETS), z.number().int().nonnegative()),
  /** null when there is not enough data to compute a rate honestly. */
  responseRate: z.number().min(0).max(1).nullable(),
  winRate: z.number().min(0).max(1).nullable(),
  confirmedValue: z.array(z.strictObject({ currency, amount: z.number().nonnegative() })),
  urgent: z.array(
    z.strictObject({
      requestId: id,
      reference: z.string(),
      title: z.string(),
      reason: z.enum(['deadline', 'approval', 'discount', 'late', 'dispute', 'new']),
      at: isoTime,
    }),
  ),
  upcoming: z.array(partnerRequest).max(5),
})
export type Dashboard = z.infer<typeof dashboard>

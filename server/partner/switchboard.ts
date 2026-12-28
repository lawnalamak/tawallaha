/**
 * The portal's RequestSource over shared/contracts/partner/switchboard.ts: requests linked to a
 * partner by its registry id. It keeps no copy of any request, and without a binding it is not
 * given to the portal at all.
 */
import { PartnerError, type ErrorCode, type PartnerRequest } from '../../shared/contracts/partner'
import {
  switchboardApplied,
  switchboardList,
  switchboardOne,
  type SwitchboardApply,
  type SwitchboardPartner,
  type SwitchboardRefusal,
  type SwitchboardRequest,
} from '../../shared/contracts/partner/switchboard'
import { callRecord, redact, type Binding } from './binding'
import type { RequestSource } from './source'

const REFUSED: Record<SwitchboardRefusal, [ErrorCode, string?]> = {
  not_found: ['not_found'],
  forbidden: ['forbidden'],
  conflict: ['conflict'],
  existing_offer: ['conflict', 'existing_offer'],
  cancelled: ['conflict', 'cancelled'],
  expired: ['expired'],
  invalid: ['invalid'],
  rate_limited: ['rate_limited'],
  offer_changed: ['conflict', 'offer_changed'],
}

const iso = (ms: number) => new Date(ms).toISOString()
const isoOrNull = (ms: number | null) => (ms === null ? null : iso(ms))

function offersOf(r: SwitchboardRequest): PartnerRequest['offers'] {
  const o = r.offer
  if (!o) return []
  const revision = o.previousPrice ? 2 : 1
  return [
    {
      id: `of_${r.reference}_${revision}`,
      revision,
      state: o.withdrawn ? 'withdrawn' : r.status === 'open' ? 'active' : 'not_selected',
      sentAt: isoOrNull(o.sentAt),
      form: 'quick',
      kind: o.kind,
      price: o.price,
      currency: o.currency,
      startsAt: isoOrNull(o.startsAt),
      durationMinutes: null,
      validUntil: isoOrNull(o.validUntil),
      extras: [],
      terms: '',
      warranty: '',
      note: '',
      attachments: [],
    },
  ]
}

function stateOf(r: SwitchboardRequest): PartnerRequest['state'] {
  if (r.status !== 'open') return r.status
  if (!r.offer) return 'new'
  if (r.offer.withdrawn) return 'open'
  return r.discountRequested ? 'negotiating' : 'offered'
}

/** An answer naming another partner is a fault of the source: nothing of it is shown. */
function toPortal(asked: SwitchboardPartner, r: SwitchboardRequest): PartnerRequest {
  if (r.partnerId !== asked.partnerId) throw Error('the switchboard answered for another partner')
  const need = redact(r.summary).slice(0, 2000) || r.reference
  return {
    id: r.id,
    reference: r.reference,
    title: need.length > 60 ? `${need.slice(0, 59)}…` : need,
    need,
    category: '',
    details: [],
    area: { city: '', district: '' },
    wantedAt: '',
    attachments: [],
    contact: null,
    exactLocation: null,
    branchId: null,
    state: stateOf(r),
    receivedAt: iso(r.receivedAt),
    updatedAt: iso(Math.max(r.receivedAt, r.offer?.sentAt ?? 0)),
    respondBy: iso(r.expiresAt),
    offers: offersOf(r),
    ...(r.offerRevision === undefined ? {} : { offerRevision: r.offerRevision }),
    discountRequest: r.discountRequested ? { at: null, message: '', answered: false } : null,
    appointment: null,
    proofs: [],
    rating: null,
    events: [],
  }
}

export function switchboardSource(
  binding: Binding | undefined,
  { timeoutMs = 5000 }: { timeoutMs?: number } = {},
): RequestSource<SwitchboardPartner> {
  const call = <T>(route: string, body: object, schema: Parameters<typeof callRecord<T, string>>[3]) =>
    callRecord<T, string>(binding, `requests/${route}`, body, schema, REFUSED, timeoutMs, ORIGIN)

  /**
   * Reads ask for the count of offer changes. A switchboard from before it refuses a body naming
   * it; a read changes nothing, so it is asked again without.
   */
  async function read<T>(
    route: 'list' | 'get',
    body: object,
    schema: Parameters<typeof callRecord<T, string>>[3],
  ) {
    try {
      return await call(route, { ...body, includeOfferRevision: true }, schema)
    } catch (error) {
      if (!(error instanceof PartnerError && error.code === 'invalid')) throw error
      return call(route, body, schema)
    }
  }

  async function get(partner: SwitchboardPartner, id: string) {
    try {
      const { request } = await read('get', { partner, id }, switchboardOne)
      if (request.id !== id) throw Error('the switchboard answered for another request')
      return toPortal(partner, request)
    } catch (error) {
      if (error instanceof PartnerError && error.code === 'not_found') return null
      throw error
    }
  }

  return {
    async list(partner) {
      const { requests, active } = await read('list', { partner }, switchboardList)
      if (active === false) throw new PartnerError('forbidden', 'not_activated')
      return requests.map((r) => toPortal(partner, r))
    },
    get,
    async apply(partner, id, command, key, expectedOfferRevision) {
      // Opening a request writes nothing.
      if (command.type === 'view') {
        const view = await get(partner, id)
        if (!view) throw new PartnerError('not_found')
        return view
      }
      let sent: SwitchboardApply
      if (command.type === 'withdraw_offer')
        sent = { partner, id, key, command: command.type, reason: command.reason }
      else if (command.type === 'send_offer' || command.type === 'revise_offer') {
        const { offer } = command
        // Refused rather than dropped: the customer would never see these.
        if (
          offer.note ||
          offer.terms ||
          offer.warranty ||
          offer.extras.length ||
          offer.attachments.length
        )
          throw new PartnerError('invalid', 'price_time_only')
        sent = {
          partner,
          id,
          key,
          command: command.type,
          consent: true,
          offer: {
            kind: offer.kind,
            price: offer.price,
            currency: offer.currency,
            startsAt: Date.parse(offer.startsAt),
            validUntil: Date.parse(offer.validUntil),
          },
        }
      } else throw new PartnerError('invalid', 'not_available')

      // Never dropped once named: a switchboard that does not know it writes nothing.
      if (expectedOfferRevision !== undefined) sent = { ...sent, expectedOfferRevision }

      let answered
      try {
        answered = await call('apply', sent, switchboardApplied)
      } catch (error) {
        // TA-21: one rolled back since the read refuses the condition it does not know. Said as
        // that, so that the sender is asked to look again and not told the offer is wrong.
        const invalid = error instanceof PartnerError && error.code === 'invalid'
        if (invalid && expectedOfferRevision !== undefined) {
          const view = await get(partner, id)
          if (view && view.offerRevision === undefined)
            throw new PartnerError('conflict', 'offer_unverified')
        }
        throw error
      }
      const { outcome, request } = answered
      const stored = request.offer
      if (request.id !== id || !stored) throw Error('the switchboard did not return the offer')
      if (sent.command === 'withdraw_offer') {
        // A replay may be answered after a newer offer: the withdrawal itself did happen.
        if (outcome === 'applied' && !stored.withdrawn) throw Error('the offer was not withdrawn')
      } else {
        // Some other offer on the request is never this one being sent.
        if (stored.key !== key) throw new PartnerError('conflict', 'existing_offer')
        const { kind, price, currency, startsAt, validUntil } = sent.offer
        const asSent =
          !stored.withdrawn &&
          stored.kind === kind &&
          stored.price === price &&
          stored.currency === currency &&
          stored.startsAt === startsAt &&
          stored.validUntil === validUntil
        if (!asSent) throw Error('the switchboard stored something else')
      }
      return toPortal(partner, request)
    },
  }
}

const ORIGIN = 'https://switchboard.internal'

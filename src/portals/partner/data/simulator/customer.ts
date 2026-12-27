/** Preview only: what the customer or the platform would do. */
import type { Notification, RequestEvent } from '../../../../../shared/contracts/partner'
import { activeOffer } from '../../domain/machine'
import { event, iso, makeRequest, nextId } from './seed'
import type { SimBusiness, SimState } from './types'

export type CustomerEvent =
  | 'new_request'
  | 'select_offer'
  | 'ask_discount'
  | 'confirm_done'
  | 'complain'
  | 'cancel'
  | 'choose_other'
  | 'accept_reschedule'
  | 'reject_reschedule'
  | 'expire'

const HOUR = 3_600_000

function notify(
  state: SimState,
  businessId: string,
  kind: Notification['kind'],
  requestId: string,
  now: number,
) {
  const biz = state.businesses[businessId]
  if (biz.notificationPrefs.muted.includes(kind)) return
  biz.notifications.unshift({ id: nextId('nt'), kind, requestId, at: iso(now), read: false })
  biz.notifications.length = Math.min(biz.notifications.length, 60)
}

/** Returns the affected request id, or null if the event does not apply. */
export function customerEvent(
  state: SimState,
  biz: SimBusiness,
  now: number,
  kind: CustomerEvent,
  requestId?: string,
): string | null {
  const id = biz.business.id
  const notifyMe = (type: Notification['kind'], request: string) => notify(state, id, type, request, now)
  if (kind === 'new_request') {
    if (!biz.business.receiving) return null
    const mine = state.requests.filter((r) => r.businessId === id).length
    const theme = biz.business.fields.join(' ').includes('طباعة') ? 'print' : 'ac'
    const made = makeRequest(id, theme, mine + 1, 'new', now)
    made.view.id = nextId('req')
    made.view.receivedAt = made.view.updatedAt = iso(now)
    made.view.events = [event('received', now, 'system')]
    made.view.respondBy = iso(now + 6 * HOUR)
    state.requests.push(made)
    state.invites[`demo-invitation-${nextId('iv')}`] = {
      businessId: id,
      requestId: made.view.id,
      expiresAt: made.view.respondBy,
    }
    notifyMe('opportunity', made.view.id)
    return made.view.id
  }
  const request = state.requests.find((r) => r.businessId === id && r.view.id === requestId)
  if (!request) return null
  const { view, customer } = request
  const offer = activeOffer(view)
  const add = (type: RequestEvent['type'], by: RequestEvent['by'] = 'customer', text = '') =>
    view.events.push(event(type, now, by, text))
  const share = () => {
    if (customer.consentsPhone) view.contact = { phone: customer.phone, sharedAt: iso(now) }
  }
  if (kind === 'select_offer' && offer && ['offered', 'negotiating'].includes(view.state)) {
    offer.state = 'accepted'
    view.state = 'awaiting_approval'
    view.appointment = {
      // Offers made in the simulator always carry both.
      startsAt: offer.startsAt!,
      durationMinutes: offer.durationMinutes!,
      proposedStartsAt: null,
    }
    share()
    add('selected')
    notifyMe('approval', view.id)
  } else if (kind === 'choose_other' && ['offered', 'negotiating'].includes(view.state)) {
    if (offer) offer.state = 'not_selected'
    if (view.discountRequest) view.discountRequest.answered = true
    view.state = 'closed'
    add('closed', 'system')
    notifyMe('system', view.id)
  } else if (kind === 'ask_discount' && view.state === 'offered' && !view.discountRequest) {
    const message = 'ممكن تخفيض بسيط؟'
    view.discountRequest = { at: iso(now), message, answered: false }
    view.state = 'negotiating'
    add('discount_requested', 'customer', message)
    notifyMe('negotiation', view.id)
  } else if (kind === 'confirm_done' && ['awaiting_customer', 'disputed'].includes(view.state)) {
    view.state = 'completed'
    add('completed')
    view.rating = { stars: 5, comment: 'ممتاز (تقييم تجريبي)' }
    add('rated')
    const { average, count } = biz.business.rating
    biz.business.rating = { average: (average * count + 5) / (count + 1), count: count + 1 }
    notifyMe('rating', view.id)
  } else if (kind === 'complain' && view.state === 'awaiting_customer') {
    view.state = 'disputed'
    add('disputed', 'customer', 'الشغل يحتاج مراجعة.')
    notifyMe('execution', view.id)
  } else if (
    kind === 'cancel' &&
    !['completed', 'cancelled', 'expired', 'declined', 'closed'].includes(view.state)
  ) {
    view.state = 'cancelled'
    view.contact = null
    view.exactLocation = null
    add('cancelled')
    notifyMe('system', view.id)
  } else if (kind === 'accept_reschedule' && view.appointment?.proposedStartsAt) {
    view.appointment.startsAt = view.appointment.proposedStartsAt
    view.appointment.proposedStartsAt = null
    add('rescheduled')
    notifyMe('approval', view.id)
  } else if (kind === 'reject_reschedule' && view.appointment?.proposedStartsAt) {
    view.appointment.proposedStartsAt = null
    add('reschedule_rejected')
  } else if (kind === 'expire' && ['new', 'open', 'offered', 'negotiating'].includes(view.state)) {
    view.respondBy = iso(now - 1)
    if (offer) offer.validUntil = iso(now - 1)
  } else return null
  view.updatedAt = iso(now)
  return view.id
}

/** Adds many fictional requests to check the interface under load. */
export function generate(state: SimState, biz: SimBusiness, now: number, count: number) {
  const states = [
    'new',
    'open',
    'offered',
    'scheduled',
    'completed',
    'completed',
    'cancelled',
    'expired',
  ] as const
  const start = state.requests.length
  for (let i = 0; i < count; i++) {
    const made = makeRequest(biz.business.id, 'ac', start + i, states[i % states.length], now)
    made.view.id = nextId('req')
    state.requests.push(made)
  }
}

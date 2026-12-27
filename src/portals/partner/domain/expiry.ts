import type { PartnerRequest } from '../../../../shared/contracts/partner'
import { event, iso } from './events'
import { activeOffer } from './machine'

/** Applies the response deadline and the offer's validity. Returns true if the request changed. */
export function expire(view: PartnerRequest, now: number) {
  if (!['new', 'open', 'offered', 'negotiating'].includes(view.state)) return false
  let changed = false
  const offer = activeOffer(view)
  if (offer?.validUntil && Date.parse(offer.validUntil) <= now) {
    offer.state = 'expired'
    view.events.push(event('offer_expired', now, 'system'))
    view.state = 'open'
    if (view.discountRequest) view.discountRequest.answered = true
    changed = true
  }
  if (!activeOffer(view) && Date.parse(view.respondBy) <= now) {
    view.state = 'expired'
    view.events.push(event('expired', now, 'system'))
    changed = true
  }
  if (changed) view.updatedAt = iso(now)
  return changed
}

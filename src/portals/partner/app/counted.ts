/**
 * TA-21: what this page last showed of each request's offer together with its count. A record that
 * stops giving the count does not make the screen forget it, so a preview opened again is still
 * held to it. Kept for the life of the page; a draft or an unconfirmed offer keeps its own.
 */
import { seenOffer, type PartnerRequest } from '../../../../shared/contracts/partner'

const shown = new Map<string, string>()

/** The mark a write from this screen is made under. */
export function heldSeen(
  businessId: string,
  request: Pick<PartnerRequest, 'id' | 'offers' | 'offerRevision'>,
) {
  const name = `${businessId}.${request.id}`
  const seen = seenOffer(request)
  if (request.offerRevision === undefined) return shown.get(name) ?? seen
  shown.set(name, seen)
  return seen
}

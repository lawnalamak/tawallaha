import { addOffer, page } from './quotes.js'
import type { Collection } from './tasks.js'
import type { Invitation } from './network.js'

export function bidResponse(
  c: Collection,
  invite: Invitation,
  form: URLSearchParams | undefined,
  now: number,
  contact?: string,
) {
  const original = c.offers.find((o) => o.nonce === invite.id)
  // A quote this provider sent through the shared link is its offer too: keep that one only.
  const shared = !original && c.offers.some((o) => o.guestId === invite.provider)
  if (shared || (original && (!invite.requested || invite.revised))) return page(200)
  if (!form) return page(200, c, invite.name, !!original, invite.allowContact)
  form.set('name', invite.name)
  form.set('nonce', invite.id)
  // Validate the new quote independently before replacing any accepted offer.
  const staged = { ...c, offers: [] as Collection['offers'] }
  const status = addOffer(staged, form, now)
  if (status !== 201) return page(status)
  const offer = staged.offers[0]
  offer.coordinate = form.get('coordinate') === 'yes'
  if (offer.coordinate && form.get('contact') !== 'yes') return page(400)
  if (form.get('contact') === 'yes') {
    if (!contact || !/^\d{7,15}$/.test(contact)) return page(400)
    offer.contact = contact
  }
  if (original) {
    if (
      offer.kind !== original.kind ||
      offer.currency !== original.currency ||
      offer.price >= original.price
    )
      return page(400)
    if (c.appointment?.ticket === invite.id) {
      if (c.appointment.stage !== 'review') return page(409)
      delete c.appointment
      c.update =
        c.language === 'ar'
          ? 'تغيّر العرض، راجع السعر والموعد واختر من جديد.'
          : 'Quote changed. Please review and choose again.'
    }
    offer.previousPrice = original.price
    c.offers[c.offers.indexOf(original)] = offer
    invite.revised = true
  } else {
    if (c.offers.length >= 8) return page(409)
    c.offers.push(offer)
  }
  delete c.checkAt
  c.notifyAt ??= now + 1500
  return page(201)
}

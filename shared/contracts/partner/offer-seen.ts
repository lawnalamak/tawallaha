/**
 * TA-17: an offer is changed or withdrawn only by someone who is looking at the offer as it stands.
 * A write may carry the mark of the offer on its sender's screen. It travels as a header, so the
 * command itself is unchanged: an old client sends none, and an old server ignores it.
 */
import type { Offer, RequestCommand } from './request'

export const OFFER_SEEN_HEADER = 'X-Partner-Offer-Seen'

/** Commands that write over whatever offer is on the request. */
export const changesOffer = (type: RequestCommand['type']) =>
  type === 'send_offer' || type === 'revise_offer' || type === 'withdraw_offer'

/** The latest offer as one line: withdrawn, replaced or repriced, it reads differently. */
export function offerMark(offers: readonly Offer[]) {
  const last = offers.at(-1)
  if (!last) return 'none'
  const { state, price, currency, sentAt, startsAt, validUntil } = last
  return encodeURIComponent(JSON.stringify([state, price, currency, sentAt, startsAt, validUntil]))
}

/**
 * Whether the latest offer is what this write would have left behind, so that a write whose answer
 * was lost is not taken for someone else's. A record that keeps no times is matched by price.
 */
export function leftBy(offers: readonly Offer[], command: RequestCommand) {
  const last = offers.at(-1)
  if (!last) return false
  if (command.type === 'withdraw_offer') return last.state === 'withdrawn'
  if (command.type !== 'send_offer' && command.type !== 'revise_offer') return false
  const sent = command.offer
  const same = (kept: string | null, wanted: string) =>
    kept === null || Date.parse(kept) === Date.parse(wanted)
  return (
    (last.state === 'active' || last.state === 'accepted') &&
    last.price === sent.price &&
    last.currency === sent.currency &&
    same(last.startsAt, sent.startsAt) &&
    same(last.validUntil, sent.validUntil)
  )
}

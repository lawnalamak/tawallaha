/**
 * TA-17: an offer is changed or withdrawn only by someone who is looking at the offer as it stands.
 * A write may carry the mark of the offer on its sender's screen. It travels in the address, so the
 * command itself is unchanged: an old client sends none, and an old server ignores it. Not a header
 * of its own, because the portal host passes on only the headers it lists.
 */
import type { Offer, RequestCommand } from './request'

export const OFFER_SEEN_PARAM = 'offer'

/** Commands that write over whatever offer is on the request. */
export const changesOffer = (type: RequestCommand['type']) =>
  type === 'send_offer' || type === 'revise_offer' || type === 'withdraw_offer'

/** FNV-1a: only ever compared for equality, so that the address shows neither price nor times. */
function digest(text: string, from: number) {
  let hash = from
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** The latest offer as a short mark: withdrawn, replaced or repriced, it reads differently. */
export function offerMark(offers: readonly Offer[]) {
  const last = offers.at(-1)
  if (!last) return 'none'
  const { state, price, currency, sentAt, startsAt, validUntil } = last
  const text = JSON.stringify([state, price, currency, sentAt, startsAt, validUntil])
  return digest(text, 0x811c9dc5) + digest(text, 0x050c5d1f)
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

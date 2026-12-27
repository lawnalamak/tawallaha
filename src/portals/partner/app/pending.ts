/**
 * An offer whose fate is unknown because the connection dropped. It is kept with its
 * idempotency key, so sending it again, even after a reload, can never create a second offer.
 */
import {
  PartnerError,
  requestCommand,
  type ErrorCode,
  type PartnerRequest,
  type RequestCommand,
} from '../../../../shared/contracts/partner'

export type OfferCommand = Extract<RequestCommand, { type: 'send_offer' | 'revise_offer' }>
export type PendingOffer = { key: string; command: OfferCommand }
export type PendingOwner = { businessId: string; employeeId: string; requestId: string }

/** Used when storage is full or blocked, for example by large attachments. */
const memory = new Map<string, PendingOffer>()
const name = (o: PendingOwner) =>
  `tawallaha.partner.pending.${o.businessId}.${o.employeeId}.${o.requestId}`

export function savePending(owner: PendingOwner, pending: PendingOffer) {
  memory.set(name(owner), pending)
  try {
    localStorage.setItem(name(owner), JSON.stringify(pending))
  } catch {
    /* the in-memory copy still covers this visit */
  }
}

export function readPending(owner: PendingOwner): PendingOffer | null {
  try {
    const saved = JSON.parse(localStorage.getItem(name(owner)) ?? 'null') as PendingOffer | null
    const command = requestCommand.safeParse(saved?.command)
    if (saved && command.success) return { key: saved.key, command: command.data as OfferCommand }
  } catch {
    /* fall through to memory */
  }
  return memory.get(name(owner)) ?? null
}

export function clearPending(owner: PendingOwner) {
  memory.delete(name(owner))
  try {
    localStorage.removeItem(name(owner))
  } catch {
    /* nothing kept */
  }
}

/** The offer is already on the request. The proposed times are exact enough to identify it. */
export function offerArrived(request: Pick<PartnerRequest, 'offers'>, command: OfferCommand) {
  const sent = command.offer
  // A record that keeps no times cannot prove which attempt an offer came from: resend asks it.
  const same = (a: string | null, b: string) => a !== null && Date.parse(a) === Date.parse(b)
  return request.offers.some(
    (o) =>
      o.price === sent.price && same(o.validUntil, sent.validUntil) && same(o.startsAt, sent.startsAt),
  )
}

/** True when the server may or may not have applied the write, or may still accept it. */
export function isUnsure(error: unknown) {
  if (!(error instanceof PartnerError)) return true
  const open: ErrorCode[] = ['network', 'unavailable', 'unauthorized', 'rate_limited']
  // A changed account says nothing about an earlier attempt with the same key.
  return open.includes(error.code) || ['bad_response', 'account_changed'].includes(error.message)
}

/**
 * An offer whose fate is unknown because the connection dropped. It is kept with its
 * idempotency key, so sending it again, even after a reload, can never create a second offer.
 */
import {
  PartnerError,
  leftBy,
  requestCommand,
  type ErrorCode,
  type PartnerRequest,
  type RequestCommand,
} from '../../../../shared/contracts/partner'

export type OfferCommand = Extract<RequestCommand, { type: 'send_offer' | 'revise_offer' }>
/** `seen` is the mark of the offer the sender was looking at; a resend carries the same one. */
export type PendingOffer = { key: string; command: OfferCommand; seen?: string }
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
    if (saved && command.success) {
      const { key, seen } = saved
      return { key, command: command.data as OfferCommand, ...(seen === undefined ? {} : { seen }) }
    }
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

/**
 * The offer is the one standing on the request. The proposed times are exact enough to identify
 * it; a record that keeps no times cannot prove which attempt an offer came from, so resend asks it.
 */
export function offerArrived(request: Pick<PartnerRequest, 'offers'>, command: OfferCommand) {
  const last = request.offers.at(-1)
  return !!last && last.startsAt !== null && last.validUntil !== null && leftBy(request.offers, command)
}

/** True when the server may or may not have applied the write, or may still accept it. */
export function isUnsure(error: unknown) {
  if (!(error instanceof PartnerError)) return true
  const open: ErrorCode[] = ['network', 'unavailable', 'unauthorized', 'rate_limited']
  // A changed account says nothing about an earlier attempt with the same key.
  return open.includes(error.code) || ['bad_response', 'account_changed'].includes(error.message)
}

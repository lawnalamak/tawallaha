/**
 * Requests and offers live in one place: the WhatsApp record. The portal keeps no copy of them; it
 * reads and writes them through this port, which the host implements (docs/portals/partner/SERVER.md).
 */
import type { PartnerRequest, RequestCommand } from '../../shared/contracts/partner'

/** Taken from the signed-in member's own record, never from anything the browser sent. */
export type PartnerRef = {
  businessId: string
  whatsapp: string
  /** Supplied only to the local invitation source; never forwarded to another service. */
  actor?: Pick<import('../../shared/contracts/partner').Employee, 'id' | 'role'>
}

export type RequestSource<Ref = PartnerRef> = {
  /** Only this partner's requests. An empty list means it really has none; a failure rejects. */
  list(partner: Ref): Promise<PartnerRequest[]>
  /** Null for a request that does not exist or belongs to someone else. */
  get(partner: Ref, id: string): Promise<PartnerRequest | null>
  /**
   * Applies `command` at most once for this partner and `key`, atomically, and refuses a second
   * first offer. Reject with PartnerError when the record refuses the write. Any other rejection
   * means the outcome is unknown, and the same key will be sent again.
   */
  apply(
    partner: Ref,
    id: string,
    command: RequestCommand,
    key: string,
    /** The count of offer changes on the sender's screen, for a record that keeps one. */
    expectedOfferRevision?: number,
  ): Promise<PartnerRequest>
}

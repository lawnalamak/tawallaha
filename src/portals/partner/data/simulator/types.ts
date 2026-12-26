import type { PartnerRequest, Session, Workspace } from '../../../../../shared/contracts/partner'

export type SimBusiness = Workspace

/** The customer's private data stays outside `view`, the only part the portal ever receives. */
export type SimRequest = {
  businessId: string
  customer: { phone: string; location: string; consentsPhone: boolean }
  view: PartnerRequest
}

export type SimState = {
  version: 1
  businesses: Record<string, SimBusiness>
  requests: SimRequest[]
  session: Session | null
  /** idempotency key -> fingerprint of the payload it was used with */
  receipts: Record<string, string>
}

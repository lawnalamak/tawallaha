import type { PartnerRequest, Session, Workspace } from '../../../../../shared/contracts/partner'

export type SimBusiness = Omit<Workspace, 'loginEmail'>

/** The customer's private data stays outside `view`, the only part the portal ever receives. */
export type SimRequest = {
  businessId: string
  customer: { phone: string; location: string; consentsPhone: boolean }
  view: PartnerRequest
}

/** Who holds a request and how far they are, kept apart from the request itself. */
export type SimTask = {
  revision: number
  employeeId: string | null
  progress: 'assigned' | 'en_route' | 'arrived'
  updatedAt: string
}

export type SimState = {
  version: 3
  /** Invitation code -> the one partner and request it was sent for. */
  invites: Record<string, { businessId: string; requestId: string; expiresAt: string }>
  /** Verified sign-in addresses. Identity is kept apart from partner profiles on purpose. */
  emails: Record<string, { businessId: string; employeeId: string }>
  challenges: Record<
    string,
    { email: string; owner: string; code: string; attempts: number; expiresAt: string; resendAt: string }
  >
  sends: Record<string, number[]>
  /** A proven email with no partner yet. */
  identity: { email: string; expiresAt: string } | null
  businesses: Record<string, SimBusiness>
  requests: SimRequest[]
  session: Session | null
  /** idempotency key -> fingerprint of the payload it was used with */
  receipts: Record<string, string>
  tasks?: Record<string, SimTask>
  /** Employees who switched themselves off duty. */
  offDuty?: string[]
  /** A number proven by code, for someone who was invited to a team. */
  phoneProof?: { phone: string; expiresAt: string }
}

/**
 * What the partner API needs from storage. A production adapter (Durable Object or D1) implements
 * this; `memory-store.ts` implements it for local tests.
 */
import type { PartnerRequest, Workspace } from '../../shared/contracts/partner'

export type BusinessRecord = Omit<Workspace, 'loginEmail'>

/** The customer's private data stays outside `view`, the only part a partner ever receives. */
export type RequestRecord = {
  businessId: string
  customer: { phone: string; location: string; consentsPhone: boolean }
  view: PartnerRequest
}

export type Member = { businessId: string; employeeId: string }
/** Keyed by the hash of the cookie value; the value itself is never stored. */
export type SessionRecord = Member & { expiresAt: string }
export type Challenge = {
  email: string
  /** Empty for signing in; the member's key when a signed-in person links an address. */
  owner: string
  codeHash: string
  attempts: number
  expiresAt: string
  resendAt: string
}

export type Tx = {
  business(id: string): Promise<BusinessRecord | undefined>
  businessByWhatsapp(phone: string): Promise<BusinessRecord | undefined>
  requests(businessId: string): Promise<RequestRecord[]>
  request(id: string): Promise<RequestRecord | undefined>
  saveRequest(record: RequestRecord): Promise<void>

  emailMember(email: string): Promise<Member | undefined>
  emailOf(member: Member): Promise<string | null>
  /** Replaces whatever address the member had. */
  linkEmail(email: string, member: Member): Promise<void>

  session(hash: string): Promise<SessionRecord | undefined>
  putSession(hash: string, record: SessionRecord): Promise<void>
  deleteSession(hash: string): Promise<void>

  challenge(id: string): Promise<Challenge | undefined>
  challengesFor(email: string, owner: string): Promise<[string, Challenge][]>
  putChallenge(id: string, challenge: Challenge): Promise<void>
  deleteChallenge(id: string): Promise<void>
  /** Times at which codes were sent to this address. */
  sends(email: string): Promise<number[]>
  putSends(email: string, times: number[]): Promise<void>

  /** Fingerprint of the write an idempotency key was used for. */
  receipt(key: string): Promise<string | undefined>
  putReceipt(key: string, print: string): Promise<void>
}

export type PartnerStore = {
  /**
   * Runs `work` alone: its reads stay true until its writes land. Everything is kept when it
   * resolves and nothing when it throws.
   */
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>
}

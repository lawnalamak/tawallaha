/**
 * What the partner API keeps itself: who may sign in, sessions, mail codes and write receipts.
 * Requests are not among them; see source.ts. `durable-store.ts` implements this on a Durable
 * Object, `memory-store.ts` in memory for local tests.
 */
import type { Role, Workspace } from '../../shared/contracts/partner'

export type BusinessRecord = Omit<Workspace, 'loginEmail' | 'directRequests'> & {
  /** The original registry's id of a partner who registered by email. Never sent to the browser. */
  registryId?: string
}

export type Member = { businessId: string; employeeId: string }
/** Keyed by the hash of the cookie value; the value itself is never stored. */
export type SessionRecord = Member & { expiresAt: string }
export type Challenge = {
  email: string
  /** Empty for signing in; the member's key when a signed-in person links an address. */
  owner: string
  /** Hash of the cookie of the browser a sign-in code belongs to. Empty for a linking code. */
  browser: string
  /** Set once the mail provider has accepted the message. */
  sent: boolean
  codeHash: string
  attempts: number
  expiresAt: string
  resendAt: string
}

/** A proven address with no partner yet, keyed by the hash of the browser's cookie. */
export type Identity = {
  email: string
  /** The code that proved it, so a registration names the address its screen showed. */
  challengeId: string
  expiresAt: string
  /** Set once registering succeeded: the same request again is answered with the same member. */
  done?: { print: string; member: Member }
}

/** A phone proof that has opened its session, kept until it would have expired anyway. */
export type UsedProof = { expiresAt: string }

/** Where the live code of one mailbox, asker and browser is found. */
export type Asked = { id: string; expiresAt: string }

export const askedKey = (email: string, owner: string, browser: string) =>
  JSON.stringify([email, owner, browser])

/** Fingerprint of the write an idempotency key was used for. `done` once the record took it. */
export type Receipt = { print: string; done: boolean; expiresAt: string }
/** Marks a request a write is on its way to, so a second one is not passed on beside it. */
export type Hold = { key: string; expiresAt: string }

export type StaffInvite = Member & {
  inviteId: string
  role: Exclude<Role, 'owner'>
  expiresAt: string
}

/** A short-lived OTP grant, bound to one browser and the invitations open when it proved its number. */
export type JoinProof = { phone: string; inviteIds: string[]; expiresAt: string }

export type Tx = {
  /** Available for the portal's own invitations, in the same transaction as membership. */
  dispatch?: import('./dispatch').DispatchStore
  business(id: string): Promise<BusinessRecord | undefined>
  businessByWhatsapp(phone: string): Promise<BusinessRecord | undefined>
  putBusiness(record: BusinessRecord): Promise<void>

  emailMember(email: string): Promise<Member | undefined>
  emailOf(member: Member): Promise<string | null>
  /** Replaces whatever address the member had. */
  linkEmail(email: string, member: Member): Promise<void>

  session(hash: string): Promise<SessionRecord | undefined>
  putSession(hash: string, record: SessionRecord): Promise<void>
  deleteSession(hash: string): Promise<void>

  challenge(id: string): Promise<Challenge | undefined>
  /** The code held for this mailbox, asker and browser, found by its index entry. */
  challengeOf(email: string, owner: string, browser: string): Promise<[string, Challenge] | undefined>
  putChallenge(id: string, challenge: Challenge): Promise<void>
  deleteChallenge(id: string): Promise<void>
  /** Times at which codes were sent to this address. */
  sends(email: string): Promise<number[]>
  putSends(email: string, times: number[]): Promise<void>
  /** Times one source did something; `key` is the action and the keyed hash of the source. */
  sourceHits(key: string): Promise<number[]>
  putSourceHits(key: string, times: number[]): Promise<void>

  identity(hash: string): Promise<Identity | undefined>
  putIdentity(hash: string, identity: Identity): Promise<void>
  deleteIdentity(hash: string): Promise<void>

  proof(hash: string): Promise<UsedProof | undefined>
  putProof(hash: string, used: UsedProof): Promise<void>

  receipt(key: string): Promise<Receipt | undefined>
  putReceipt(key: string, receipt: Receipt): Promise<void>
  deleteReceipt(key: string): Promise<void>
  hold(request: string): Promise<Hold | undefined>
  putHold(request: string, hold: Hold): Promise<void>
  deleteHold(request: string): Promise<void>

  staffMember(phone: string): Promise<Member | undefined>
  setStaffMember(phone: string, member: Member | null): Promise<void>
  staffInvites(phone: string): Promise<StaffInvite[]>
  putStaffInvites(phone: string, invites: StaffInvite[]): Promise<void>
  joinProof(browser: string): Promise<JoinProof | undefined>
  setJoinProof(browser: string, proof: JoinProof | null): Promise<void>
  unlinkEmail(member: Member): Promise<void>
}

export type PartnerStore = {
  /**
   * Runs `work` alone: its reads stay true until its writes land. Everything is kept when it
   * resolves and nothing when it throws.
   */
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>
  /** Removes what has expired. Returns when the next item expires, or null if none will. */
  purge(now: number): Promise<number | null>
}

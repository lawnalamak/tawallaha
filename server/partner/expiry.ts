/** Which stored items stop mattering, and when. Both stores clean up by these rules. */
import type {
  Asked,
  Challenge,
  Hold,
  Identity,
  Receipt,
  SessionRecord,
  UsedProof,
  JoinProof,
  StaffInvite,
} from './store'

/** Sends older than this no longer count against the hourly limit. */
export const SEND_WINDOW_MS = 3_600_000
/** A resend is recognised for this long, far past any request's deadline. */
export const RECEIPT_MS = 7 * 24 * 3_600_000

export const expiry = {
  sessions: (value: SessionRecord) => Date.parse(value.expiresAt),
  challenges: (value: Challenge) => Date.parse(value.expiresAt),
  asked: (value: Asked) => Date.parse(value.expiresAt),
  identities: (value: Identity) => Date.parse(value.expiresAt),
  sends: (times: number[]) => Math.max(0, ...times) + SEND_WINDOW_MS,
  sources: (times: number[]) => Math.max(0, ...times) + SEND_WINDOW_MS,
  proofs: (value: UsedProof) => Date.parse(value.expiresAt),
  receipts: (value: Receipt) => Date.parse(value.expiresAt),
  holds: (value: Hold) => Date.parse(value.expiresAt),
  joinProofs: (value: JoinProof) => Date.parse(value.expiresAt),
  // Individual expired invitations are always ignored. Drop the entire index once the last one expires.
  staffInvites: (values: StaffInvite[]) =>
    Math.max(0, ...values.map((value) => Date.parse(value.expiresAt))),
}
export type Expiring = keyof typeof expiry
export const EXPIRING = Object.keys(expiry) as Expiring[]

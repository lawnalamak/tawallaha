import type { LiveReport, LiveSection, Permission as LivePermission } from '../../../../shared/contracts/admin/index.js'
/**
 * What the admin server needs from the host. Bind these to real storage, a verification provider and a mail
 * sender; nothing here opens a database, a network connection or a secret store by itself.
 */
import type { AiCall, AuditEntry, Cost, DataBasis, LoginEvent, PageAsk, PartnerRow, Permission, RequestExtras, RequestRow, Role, SourcePage, UserRow, Windows } from '../../../../shared/contracts/admin/index.js'

export interface StaffRecord {
  id: string; name: string; email: string; role: Role; active: boolean; invited: boolean
  lastLoginAt: number; version: number
  passwordHash?: string
  /** The authenticator secret, sealed by the verification provider. */
  totpSealed?: string
  /** Time step of the last accepted code: that step and older ones are never accepted again. */
  totpStep?: number
}
export interface SessionRecord {
  /** Public handle, safe to list. The cookie value is never stored: the record key is its digest. */
  id: string
  staffId: string; startedAt: number; lastActiveAt: number; expiresAt: number; ip: string; device: string
}
export interface ChallengeRecord { staffId: string; expiresAt: number }
export interface InviteRecord { staffId: string; expiresAt: number }
export interface EnrollmentRecord {
  staffId: string; inviteKey: string; passwordHash: string; totpSealed: string; expiresAt: number; tries: number
}
export interface AttemptRecord { count: number; lockedUntil: number; expiresAt: number }
export interface ReceiptRecord { fingerprint: string; done: boolean; at: number }
export interface RoleRecord { permissions: Permission[] }

export interface Tables {
  callbacks: import('../../../../shared/contracts/admin/index.js').Callback
  staff: StaffRecord
  sessions: SessionRecord
  challenges: ChallengeRecord
  invites: InviteRecord
  enrollments: EnrollmentRecord
  attempts: AttemptRecord
  logins: LoginEvent
  audit: AuditEntry
  receipts: ReceiptRecord
  roles: RoleRecord
}
export type Table = keyof Tables

export interface StoreTx {
  get<T extends Table>(table: T, key: string): Promise<Tables[T] | undefined>
  put<T extends Table>(table: T, key: string, value: Tables[T]): Promise<void>
  delete(table: Table, key: string): Promise<void>
  entries<T extends Table>(table: T): Promise<[string, Tables[T]][]>
}

/**
 * `transaction` must be serializable and all-or-nothing: nothing is kept when `run` throws, and values read or
 * written are copies. One-time codes, invitations and attempt limits are only as safe as this guarantee.
 * `test/store-contract.ts` checks an implementation.
 */
export interface AdminStore {
  transaction<R>(run: (tx: StoreTx) => Promise<R>): Promise<R>
}

export interface VerificationProvider {
  hashPassword(password: string): Promise<string>
  /** With no stored hash (unknown account) spend the same time and answer false. */
  verifyPassword(password: string, stored: string | undefined): Promise<boolean>
  /** True for common or leaked passwords. Length is checked by the server. */
  isWeakPassword(password: string): Promise<boolean>
  /** Base32 without padding, at least 160 bits. */
  newTotpSecret(): string
  /** The time step the code belongs to (one step of drift each way), or undefined. */
  matchTotp(secret: string, code: string, now: number): Promise<number | undefined>
  seal(secret: string): Promise<string>
  open(sealed: string): Promise<string>
}

/** Sends the invitation link to the invited address. The link is never returned by any endpoint. */
export interface InviteDelivery {
  send(message: { email: string; name: string; link: string; expiresAt: number }): Promise<void>
}

/**
 * What one source holds. `since`: records are complete from this time on (0 for all history). `partial`: the source
 * can see only some of its records, so they are listed as that and never counted.
 */
export interface SourceData<T> { rows: T[]; asOf: number; since: number; partial?: boolean }

/**
 * A source too large to hand over whole. It gives one page at a time, and counts its own records for the overview:
 * the numbers in `tally`, which snapshot.ts checks one by one.
 */
export interface PagedSource<T> {
  page(ask: PageAsk): Promise<SourcePage<T>>
  figures(windows: Windows): Promise<{ asOf: number; since: number; partial?: boolean; stopped?: unknown; tally: unknown }>
}
export type RecordSource<T> = (() => Promise<SourceData<T>>) | PagedSource<T>

/**
 * Where records come from: the overview counts them, and the record screens list them. Each source is optional and
 * read only, and is only asked for a caller allowed to see what it holds. It may hand over more than the contract
 * names: the extra is dropped. docs/portals/admin/READ_BINDING.md lists every field and where it comes from.
 */
export interface Sources {
  contact?: (id: string) => Promise<{ name: string; phone: string }>
  requests?: RecordSource<RequestRow>
  users?: RecordSource<UserRow>
  partners?: () => Promise<SourceData<PartnerRow>>
  /** The extra sections of one request's screen. `{}` when there is nothing to add. */
  requestDetail?: (id: string) => Promise<RequestExtras>
  /** `{ separate, name }`: whether the records above come from an index opened beside the first, and which. */
  index?: () => Promise<unknown>
  /** Only `at` and `userRating` are used, for the satisfaction figure. */
  aiCalls?: () => Promise<SourceData<AiCall>>
  costs?: () => Promise<SourceData<Cost>>
}
export type OverviewSources = Sources

export interface AdminServerOptions {
  voice?: (operator:string, data: Record<string,unknown>) => Promise<import('../../../../shared/contracts/admin/index.js').VoiceSignal>
  partnerProof?: (id: string) => Promise<number | null | undefined>
  live?: (section: LiveSection, permissions: readonly LivePermission[]) => Promise<LiveReport>
  /** Without a source, its figures answer `not_connected`. */
  sources?: OverviewSources
  /** Where business days start. Default: Riyadh (+180). */
  utcOffsetMinutes?: number
  /** A source slower than this counts as failed. */
  sourceTimeoutMs?: number
  store: AdminStore
  verifier: VerificationProvider
  /** Without it, inviting staff fails: there is no other way for a link to reach its owner. */
  invites?: InviteDelivery
  /** The only origin allowed to call the API, for example `https://admin.example.com`. */
  origin: string
  /** Where the console is served; invitation links are `<appUrl>#/invite/<token>`. Defaults to `<origin>/admin/`. */
  appUrl?: string
  /** The caller's network address, from a header the host itself sets (on Cloudflare: `cf-connecting-ip`). */
  clientIp: (request: Request) => string
  now?: () => number
  /** How records are labelled in the session. Required: a server with fake data must say `demo`. */
  basis: DataBasis
  /** Told about unexpected failures. The client only ever receives `server`. */
  onError?: (error: unknown) => void
}

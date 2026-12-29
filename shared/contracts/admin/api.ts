import type { Stopped } from './paging.js'
import type { AiCall, Alert, AuditEntry, Budget, Cost, LoginEvent, Message, Partner, ServiceRequest, Session, Staff, StaffSession, SystemStatus, Ticket, User } from './types.js'
import type { PartnerRow, RequestRow, RequestView, UserRow } from './records.js'
import type { Permission, Role } from './permissions.js'
import type { Overview, OverviewQuery } from './overview.js'

export interface Resources {
  requests: RequestRow; users: UserRow; partners: PartnerRow; messages: Message; aiCalls: AiCall
  tickets: Ticket; staff: Staff; sessions: StaffSession; logins: LoginEvent; audit: AuditEntry
  costs: Cost; budgets: Budget
}
export type Resource = keyof Resources

export const RESOURCE_PERMISSION: Record<Resource, Permission> = {
  requests: 'requests.view', users: 'users.view', partners: 'partners.view', messages: 'comms.view',
  aiCalls: 'ai.view', tickets: 'support.view', staff: 'staff.view', sessions: 'staff.view', logins: 'staff.view',
  audit: 'audit.view', costs: 'finance.view', budgets: 'finance.view',
}

export interface Query {
  q?: string
  /** Exact-match filters; a value with commas matches any of them. */
  filters?: Record<string, string>
  from?: number
  to?: number
  /** Timestamp field the from/to range applies to; defaults to the record's creation time. */
  timeField?: string
  sort?: string
  dir?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  /** From `Page.cursors`; where given, it takes the place of `page`. */
  cursor?: string
}
export interface Page<T> {
  choices?: Record<string,string[]>
  rows: T[]; page: number; pageSize: number
  /** Left out when a source read a page at a time cannot tell without reading everything. */
  total?: number
  /** Set for a source read a page at a time: the way to the neighbouring pages, and the columns it can sort by. */
  cursors?: { next?: string; prev?: string }
  sortable?: string[]
  /** Set for records read from a source: when it was right, and from when it is complete (0: all history). */
  asOf?: number; since?: number
  /** The source can see only some of its records: `total` counts what it saw, not what there is. */
  partial?: boolean
  /** The fields at least one record has, so a screen never offers to filter on what nothing provides. */
  fields?: string[]
  /** Requests only: records in each status, whatever is filtered or paged. */
  counts?: Record<string, number>
  /** The source's events are being refused. Given to the owner alone. */
  stopped?: Stopped
}

export const ACTIONS = {
  'request.assign': 'requests.intervene',
  'request.retry': 'requests.intervene',
  'request.takeover': 'requests.intervene',
  'request.resolve': 'requests.intervene',
  'request.cancel': 'requests.cancel',
  'user.block': 'users.block',
  'user.unblock': 'users.block',
  'user.delete': 'privacy.manage',
  'partner.verify': 'partners.review',
  'partner.reject': 'partners.review',
  'partner.suspend': 'partners.suspend',
  'partner.reinstate': 'partners.suspend',
  'ticket.assign': 'support.manage',
  'ticket.resolve': 'support.manage',
  'staff.setRole': 'staff.manage',
  'staff.disable': 'staff.manage',
  'session.revoke': 'staff.manage',
  'staff.add': 'staff.manage',
  'staff.reinvite': 'staff.manage',
  'role.setPermission': 'staff.manage',
  'ticket.note': 'support.manage',
  'budget.set': 'finance.budgets',
} as const satisfies Record<string, Permission>
export type ActionName = keyof typeof ACTIONS

export interface ActionInput {
  action: ActionName
  targetId: string
  reason: string
  /** Same key, same result: the server must never execute it twice. */
  idempotencyKey: string
  /** Optimistic lock: rejected with `conflict` if the record changed meanwhile. */
  expectedVersion?: number
  value?: string
}

export type ApiErrorCode = 'unauthenticated' | 'bad_credentials' | 'bad_code' | 'bad_invite' | 'weak_password' | 'expired' | 'locked' | 'forbidden' | 'mfa_required' | 'not_found' | 'conflict' | 'invalid' | 'unsafe_retry' | 'offline' | 'server' | 'unavailable' | 'not_built' | 'not_connected' | 'not_provided'
export class ApiError extends Error {
  constructor(public code: ApiErrorCode, message: string = code) { super(message) }
}

/**
 * What the owner is told of the index the records are read from: the name of a separate one (a part of the records,
 * without what the first holds), or that it could not be verified. Empty means the first index as the reader confirmed
 * it, or a deployment that reads no records; it is also all that anyone but the owner is ever given.
 */
export interface IndexInUse { separate?: string; unverified?: true }

export interface PlaygroundResult { version: string; simulated: boolean; intent: string; reply: string; flags: string[] }

/**
 * `secret` is base32 (see `isTotpSecret`) and is sent once, only in this answer.
 * The lifetime is relative, so a device with a wrong clock neither loses the step nor keeps the secret.
 */
export interface Enrollment { enrollmentId: string; email: string; secret: string; expiresInSeconds: number }
export const MIN_PASSWORD = 12

export type LiveSection = 'home' | 'system' | 'comms' | 'ai' | 'support' | 'finance'
export interface LiveReport {
  priorProofs?: { at: number; phone: string; partnerId: string; city?: string }[]
  codes?: { at: number; suffix: string; status: string; deliveredAt?: number; verifiedAt?: number; failedAt?: number; partnerId?: string; city?: string }[]
  at: number
  sources: { app?: boolean; channel?: boolean; portal?: boolean }
  stats: Record<string, number | boolean | string | undefined>
  feedback?: { kind: 'report' | 'rating'; at: number; stars?: number }[]
  prices?: { currency: string; price: number; kind?: 'total' | 'visit'; at?: number }[]
}
export type Callback = {
  id: string; partner: string; request?: string; due: number; revision: number
  updated: number; stage: 'waiting' | 'working' | 'done' | 'cancelled'
}
export type VoiceSignal = { state: string; ready?: string[]; id?: string; sdp?: string }
export type PbxInput = { action:string; partner?:string; request?:string; id?:string; revision?:number; due?:number; sdp?:string }
export type PbxView = {
  at: number; items: Callback[]; calls: { at:number; partner:string; connected:boolean }[]
  voice: VoiceSignal; partners: PartnerRow[]; requests: RequestRow[]
  incomplete: boolean; requestError: boolean
}

export interface AdminApi {
  switchboard?(): Promise<PbxView>
  switchboardAction?(input: PbxInput): Promise<VoiceSignal>
  live?(section: LiveSection): Promise<LiveReport>
  /** Rejects with `unauthenticated` when there is no live session. */
  session(): Promise<Session>
  /** First factor only: returns a challenge, never a session. */
  login(email: string, password: string): Promise<{ challengeId: string; expiresAt: number }>
  /** Second factor: the only way to obtain a session. */
  verifyCode(challengeId: string, code: string): Promise<Session>
  logout(): Promise<void>
  /** Only for an invitation issued by someone with `staff.manage`. There is no public sign-up. */
  acceptInvite(token: string, password: string): Promise<Enrollment>
  /** Activates the account. It does not sign in: the employee then logs in with both factors. */
  confirmEnrollment(enrollmentId: string, code: string): Promise<void>
  /** Discards a pending secret. Succeeds for an unknown or finished id. */
  cancelEnrollment(enrollmentId: string): Promise<void>
  list<R extends Resource>(resource: R, query?: Query): Promise<Page<Resources[R]>>
  /** The overview's numbers, counted where the records are. See `overview.ts`. */
  overview(query?: OverviewQuery): Promise<Overview>
  /**
   * Rows for the screens that still count in the browser. The demo has them; the server build rejects with
   * `not_built` until each screen gets its own server contract.
   */
  records(): Promise<Records>
  request(id: string): Promise<RequestView>
  indexInUse(): Promise<IndexInUse>
  act(input: ActionInput): Promise<{ replayed: boolean }>
  revealContact(userId: string, reason: string): Promise<{ name: string; phone: string }>
  alerts(): Promise<Alert[]>
  roles(): Promise<Record<Role, readonly Permission[]>>
  system(): Promise<SystemStatus>
  playground(message: string, versions: string[]): Promise<PlaygroundResult[]>
}

/** Names, phone numbers, request text and reasons are not part of these rows. */
export interface RecordRows {
  requests: Pick<ServiceRequest, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'completedAt' | 'status' | 'category' | 'city' | 'firstResponseMs' | 'offersCount'>
  users: Pick<User, 'id' | 'createdAt'>
  partners: Pick<Partner, 'id' | 'status' | 'available' | 'coverage' | 'services'>
  aiCalls: AiCall
  messages: Message
  costs: Cost
}
export type RecordSection = keyof RecordRows

/**
 * The three answers a screen must keep apart:
 * - `ok`: the source answered. No rows means there is no data, which is not a failure.
 *   Records are complete from `since` on (0: all history); records still open are included however old.
 * - `unavailable`: nothing is known. Never show it as zero.
 * - `forbidden`: the caller's role may not see it.
 */
export type Section<T> =
  | { state: 'ok'; rows: T[]; asOf: number; since: number }
  | { state: 'unavailable'; reason: 'not_connected' | 'failed' }
  | { state: 'forbidden' }

export type Records = { [K in RecordSection]: Section<RecordRows[K]> }

/** Sent with the value `user` on the first request after real input. Only that renews the idle limit. */
export const ACTIVITY_HEADER = 'x-admin-activity'

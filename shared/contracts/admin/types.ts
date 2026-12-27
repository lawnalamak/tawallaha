import type { MessageStatus, RequestStatus } from './statuses.js'
import type { Permission, Role } from './permissions.js'
import type { Feature, Unavailable } from './records.js'

/** Every record carries its origin so demo or estimated values are never presented as actual. */
export type DataBasis = 'actual' | 'estimated' | 'demo'
export type Priority = 'critical' | 'high' | 'normal' | 'low'

export interface ServiceRequest {
  id: string; userId: string; createdAt: number; updatedAt: number; completedAt?: number
  status: RequestStatus; category: string; city: string; language: string
  need: string; priority: Priority; assigneeId?: string; version: number
  firstResponseMs: number; offersCount: number; costUsd: number
  stuckReason?: string; suggestedAction?: string; attentionSince?: number; retries: number
}

export interface TimelineEvent { at: number; kind: 'status' | 'message' | 'search' | 'offer' | 'approval' | 'error' | 'staff'; text: string }

export interface RequestDetail extends ServiceRequest {
  understanding: { goal: string; city: string; budget?: string; confidence: number }
  customer: { name: string; phone: string }
  searches: { at: number; query: string; results: number }[]
  contacts: { partnerId: string; partnerName: string; messageId: string; status: MessageStatus; at: number }[]
  offers: { partnerName: string; price: number; currency: string; at: number; note: string }[]
  negotiations: { at: number; text: string }[]
  approvals: { at: number; what: string; decision: 'pending' | 'approved' | 'rejected' }[]
  appointments: { at: number; what: string }[]
  errors: { at: number; code: string; text: string }[]
  costs: { category: CostCategory; amountUsd: number; basis: DataBasis }[]
  timeline: TimelineEvent[]
}

export type UserStatus = 'active' | 'blocked' | 'deletion_requested' | 'deleted'
export interface User {
  id: string; name: string; phone: string; language: string; country: string; city: string
  createdAt: number; lastActiveAt: number; status: UserStatus; requests: number; costUsd: number
  rating?: number; complaints: number; abuseFlags: number; preferences: string[]; version: number
}

export type PartnerStatus = 'pending' | 'verified' | 'suspended' | 'rejected'
export interface Partner {
  id: string; name: string; kind: 'company' | 'individual'; guest: boolean; status: PartnerStatus
  available: boolean; city: string; coverage: string[]; services: string[]; branches: number
  responseRate: number; acceptRate: number; completionRate: number; rating: number; complaints: number
  createdAt: number; lastResponseAt: number; suspendReason?: string; version: number
}

export interface Message {
  id: string; requestId: string; direction: 'in' | 'out'; channel: 'whatsapp' | 'voice'
  status: MessageStatus; at: number; deliveredAt?: number; failure?: string; delayMs: number; costUsd: number
}

export type AiOutcome = 'ok' | 'not_understood' | 'wrong_answer' | 'unproven_claim' | 'failed' | 'handoff'
export interface AiCall {
  id: string; requestId: string; userId: string; at: number; model: string; promptVersion: string
  language: string; dialect: string; tokensIn: number; tokensOut: number; costUsd: number
  latencyMs: number; outcome: AiOutcome; userRating?: number
}

export interface Ticket {
  id: string; kind: 'support' | 'complaint' | 'appeal'; priority: Priority; status: 'open' | 'pending' | 'resolved'
  cause: string; subjectId: string; requestId?: string; assigneeId?: string
  createdAt: number; firstResponseAt?: number; resolvedAt?: number; rating?: number; version: number
  log: { at: number; by: string; text: string }[]
}

export interface Staff { id: string; name: string; email: string; role: Role; mfaEnrolled: boolean; active: boolean; lastLoginAt: number; version: number
  /** Invited but not yet activated: cannot sign in. */
  invited: boolean }
export interface StaffSession { id: string; staffId: string; startedAt: number; ip: string; device: string }
export interface LoginEvent { id: string; staffId: string; at: number; result: 'ok' | 'failed' | 'mfa_failed'; ip: string }
export interface AuditEntry { id: string; at: number; actorId: string; role: Role; action: string; target: string; reason: string; result: 'ok' | 'denied' | 'rejected' }

export type CostCategory = 'openai' | 'whatsapp' | 'search' | 'calls' | 'hosting'
export interface Cost { id: string; at: number; category: CostCategory; amountUsd: number; basis: DataBasis; source: string }
export interface Budget { category: CostCategory; monthlyUsd: number; version: number }

export interface Alert { id: string; severity: 'critical' | 'warning'; titleAr: string; titleEn: string; link: string; at: number }

export interface SystemStatus {
  components: { name: string; kind: 'server' | 'database' | 'queue' | 'integration'; state: 'ok' | 'degraded' | 'down' | 'unknown'; detail: string; latencyMs?: number; backlog?: number }[]
  releases: { name: string; version: string; at: number }[]
  backups: { name: string; at?: number; state: 'ok' | 'failed' | 'unknown' }[]
  flags: { name: string; enabled: boolean; note: string }[]
  errors: { at: number; code: string; count: number }[]
}

export interface Session { staffId: string; name: string; role: Role; permissions: readonly Permission[]; mfaVerified: boolean; expiresAt: number; basis: DataBasis
  /** Screens and operations this deployment cannot serve. The console disables them. */
  unavailable?: Partial<Record<Feature, Unavailable>> }

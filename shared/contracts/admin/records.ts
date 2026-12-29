/**
 * The rows of the requests, people and partners screens.
 *
 * Only the id (and what a screen cannot exist without) is required. A field the source has nothing for is left out:
 * never a zero, an empty string or a guess. See docs/portals/admin/READ_BINDING.md for where each one comes from.
 */
import type { MessageStatus, RequestStatus } from './statuses.js'
import type { CostCategory, DataBasis, PartnerStatus, Priority, TimelineEvent, UserStatus } from './types.js'

export interface RequestRow {
  /** Opaque: never a phone number, a chat name or a link token. */
  id: string
  status: RequestStatus
  userId?: string; createdAt?: number; updatedAt?: number; completedAt?: number
  category?: string; city?: string; language?: string
  /** Only wording the customer approved for sharing. Never chat messages. */
  need?: string
  priority?: Priority; assigneeId?: string; firstResponseMs?: number; offersCount?: number; costUsd?: number
  stuckReason?: string; suggestedAction?: string; attentionSince?: number; retries?: number; version?: number
}

export interface UserRow {
  requestCity?: string
  id: string
  /** Masked by the server before it leaves. A person's name is not sent at all: only `revealContact` gives it. */
  phone?: string
  language?: string; country?: string; city?: string; createdAt?: number; lastActiveAt?: number
  status?: UserStatus; requests?: number; costUsd?: number
  rating?: number; complaints?: number; abuseFlags?: number; preferences?: string[]; version?: number
}

export interface PartnerRow {
  lastPhoneVerification?: number | null
  phone?: string
  id: string
  /** A company's name only. A person's, or one whose `kind` the source does not say, is not sent. */
  name?: string
  kind?: 'company' | 'individual'; guest?: boolean; status?: PartnerStatus; available?: boolean
  city?: string; coverage?: string[]; services?: string[]; branches?: number
  responseRate?: number; acceptRate?: number; completionRate?: number; rating?: number; complaints?: number
  createdAt?: number; lastResponseAt?: number; suspendReason?: string; version?: number
}

export const APPOINTMENT_STAGES = ['review', 'waiting', 'confirmed', 'working', 'reported', 'complete', 'disputed'] as const
export type AppointmentStage = (typeof APPOINTMENT_STAGES)[number]

/** What one request has beyond its row. A missing section is unknown; an empty one is none. */
export interface RequestExtras {
  contacts?: { partnerId?: string; partnerName?: string; partnerKind?: 'company' | 'individual'; status?: MessageStatus; at?: number }[]
  offers?: { partnerName?: string; partnerKind?: 'company' | 'individual'; price: number; currency: string; kind?: 'total' | 'visit'; slot?: string; note?: string; at?: number; withdrawn?: boolean }[]
  approvals?: { decision: 'pending' | 'approved' | 'rejected'; what?: string; at?: number }[]
  appointments?: { stage?: AppointmentStage; what?: string; at?: number }[]
  errors?: { code: string; text?: string; at?: number }[]
}

/** One request as its screen receives it. The demo also fills the sections no real source has yet. */
export interface RequestView extends RequestRow, RequestExtras {
  /** Why none of the extra sections could be read. */
  detail?: 'not_connected' | 'failed'
  understanding?: { goal: string; city: string; budget?: string; confidence: number }
  customer?: { name?: string; phone: string }
  searches?: { at: number; query: string; results: number }[]
  negotiations?: { at: number; text: string }[]
  costs?: { category: CostCategory; amountUsd: number; basis: DataBasis }[]
  timeline?: TimelineEvent[]
}

/** Why a screen, or an operation, is not there in this deployment. Absent means it works. */
export type Unavailable = 'not_built' | 'not_connected'
export type Feature = 'requests' | 'urgent' | 'users' | 'partners' | 'ai' | 'comms' | 'finance' | 'support' | 'system' | 'coverage' | 'recordActions' | 'reveal'

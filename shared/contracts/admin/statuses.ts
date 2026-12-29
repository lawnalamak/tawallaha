/** Request lifecycle shown by the operations center. `server` records how far the current server supports each state. */
export type ServerSupport = 'partial' | 'missing'

export const REQUEST_STATUSES = [
  'new', 'understanding', 'searching', 'contacting', 'awaiting_partner', 'offers_received', 'negotiating',
  'awaiting_approval', 'coordinated', 'in_progress', 'completed', 'paused', 'stuck', 'cancelled', 'needs_human',
] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

export interface StatusInfo { ar: string; en: string; server: ServerSupport; note: string }

/**
 * `partial`: the WhatsApp server keeps something for this state inside one conversation (checked against
 * intelligence-engine 3b0a67d). No state is queryable across conversations: see INTEGRATION_GAPS.md.
 */
export const STATUS_INFO: Record<RequestStatus, StatusInfo> = {
  new: { ar: 'جديد', en: 'New', server: 'partial', note: 'inbound message in one conversation' },
  understanding: { ar: 'جاري فهم الطلب', en: 'Understanding', server: 'missing', note: 'intelligence engine call, not persisted' },
  searching: { ar: 'جاري البحث', en: 'Searching', server: 'missing', note: 'discovery step, not persisted' },
  contacting: { ar: 'جاري التواصل', en: 'Contacting', server: 'partial', note: 'collection.invites: pending' },
  awaiting_partner: { ar: 'بانتظار رد الجهات', en: 'Awaiting partners', server: 'partial', note: 'appointment stage waiting' },
  offers_received: { ar: 'عروض وصلت', en: 'Offers received', server: 'partial', note: 'collection.offers' },
  negotiating: { ar: 'قيد التفاوض', en: 'Negotiating', server: 'partial', note: 'offer.previousPrice, invitation followup' },
  awaiting_approval: { ar: 'بانتظار موافقة العميل', en: 'Awaiting approval', server: 'partial', note: 'thread.proposal; appointment stage review' },
  coordinated: { ar: 'تم التنسيق', en: 'Coordinated', server: 'partial', note: 'appointment stage confirmed' },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress', server: 'partial', note: 'appointment stage working, reported' },
  completed: { ar: 'مكتمل', en: 'Completed', server: 'partial', note: 'appointment stage complete; engine task done' },
  paused: { ar: 'متوقف مؤقتًا', en: 'Paused', server: 'partial', note: 'paused by app user' },
  stuck: { ar: 'متعثر', en: 'Stuck', server: 'partial', note: 'appointment stage disputed only; no timeout rule' },
  cancelled: { ar: 'ملغي', en: 'Cancelled', server: 'partial', note: 'engine task cancelled' },
  needs_human: { ar: 'يحتاج تدخل موظف', en: 'Needs staff', server: 'missing', note: '' },
}

export const TERMINAL: readonly RequestStatus[] = ['completed', 'cancelled']
export const ATTENTION: readonly RequestStatus[] = ['stuck', 'needs_human']

/** Delivery states are distinct: `accepted` means the provider took the message, not that it reached the device. */
export const MESSAGE_STATUSES = ['accepted', 'sent', 'delivered', 'read', 'failed', 'received'] as const
export type MessageStatus = (typeof MESSAGE_STATUSES)[number]

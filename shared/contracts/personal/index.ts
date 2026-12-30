/**
 * عقد الربط بين تطبيق الأفراد والخادم. الإصدار 1.
 *
 * الخادم هو مصدر الحقيقة: كل حالة طلب أو حدث تقدم أو عرض يظهر في التطبيق يأتي منه.
 * التطبيق يرسل أوامر متكررة الأمان (لكل أمر id يولّده الجهاز) ويستقبل لقطة كاملة.
 */
import { z } from 'zod'

export const PROTOCOL_VERSION = 1

const id = z.string().min(1).max(80)
const iso = z.iso.datetime({ offset: true })
const short = z.string().max(200)
const long = z.string().max(8000)
const httpUrl = z.url({ protocol: /^https?$/ })

export const channelSchema = z.enum(['app', 'whatsapp'])

export const attachmentSchema = z.object({
  id,
  kind: z.enum(['image', 'file', 'audio', 'location', 'link']),
  name: short,
  mime: z.string().max(120).optional(),
  size: z.number().int().nonnegative().optional(),
  durationSec: z.number().nonnegative().optional(),
  /** رابط مؤقت من الخادم، أو رابط الويب نفسه لنوع link. */
  url: z.string().max(2000).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
})
export type Attachment = z.infer<typeof attachmentSchema>

export const messageSchema = z.object({
  id,
  from: z.enum(['me', 'assistant', 'system']),
  at: iso,
  text: long,
  channel: channelSchema,
  requestId: id.optional(),
  replyTo: id.optional(),
  attachments: z.array(attachmentSchema).max(10).default([]),
  /** للرسالة المرسلة فقط. 'queued' تعني أنها على الجهاز ولم تصل الخادم. */
  delivery: z.enum(['queued', 'sent', 'failed']).optional(),
  /** بطاقات تفاعلية مرتبطة بالرسالة، تُقرأ من اللقطة نفسها. */
  cards: z
    .array(z.object({ type: z.enum(['results', 'offers', 'approval', 'appointment']), ref: id }))
    .max(6)
    .default([]),
})
export type Message = z.infer<typeof messageSchema>

export const requestStatusSchema = z.enum([
  'received',
  'searching',
  'contacting',
  'offers',
  'confirmed',
  'in_progress',
  'completed',
  'paused',
  'cancelled',
  'problem',
])
export type RequestStatus = z.infer<typeof requestStatusSchema>

/** أحداث التقدم المؤكدة. لا يضيف التطبيق حدثًا من عنده. */
export const eventTypeSchema = z.enum([
  'created',
  'understood',
  'searching',
  'providers_found',
  'approval_requested',
  'approval_decided',
  'sent',
  'offer_received',
  'offer_updated',
  'compared',
  'awaiting_confirmation',
  'confirmed',
  'started',
  'completed',
  'edited',
  'paused',
  'resumed',
  'cancelled',
  'problem',
])
export type EventType = z.infer<typeof eventTypeSchema>
export const timelineEventSchema = z.object({
  id,
  at: iso,
  type: eventTypeSchema,
  note: short.optional(),
})
export type TimelineEvent = z.infer<typeof timelineEventSchema>

export const requestSchema = z.object({
  invited: z.number().int().min(0).max(5).optional(),
  id,
  ref: z.string().max(24),
  title: short,
  detail: long,
  status: requestStatusSchema,
  channel: channelSchema,
  createdAt: iso,
  updatedAt: iso,
  nextStep: short.optional(),
  budget: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  saved: z.boolean().default(false),
  events: z.array(timelineEventSchema),
})
export type Request = z.infer<typeof requestSchema>

/** نتيجة مرنة لأي نوع احتياج. كل حقل اختياري يظهر فقط إذا توفر. */
export const resultSchema = z.object({
  id,
  requestId: id,
  /** نوع حر: product, service, property, car, store, technician, restaurant, supplier, place, ... */
  kind: z.string().max(40),
  /** web_search: من بحث عام غير مؤكد. provider: من الجهة نفسها. */
  origin: z.enum(['web_search', 'provider']),
  title: short,
  images: z.array(httpUrl).max(8).default([]),
  price: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  location: short.optional(),
  distanceKm: z.number().nonnegative().optional(),
  rating: z
    .object({ value: z.number().min(0).max(5), count: z.number().int().nonnegative() })
    .optional(),
  specs: z
    .array(z.object({ label: short, value: short }))
    .max(24)
    .default([]),
  source: z.object({ name: short, url: httpUrl.optional() }),
  updatedAt: iso.optional(),
  availability: z.enum(['available', 'unavailable', 'unknown']).default('unknown'),
  pros: z.array(short).max(8).default([]),
  cons: z.array(short).max(8).default([]),
  match: z
    .object({ level: z.enum(['high', 'medium', 'low']), reasons: z.array(short).max(6) })
    .optional(),
})
export type Result = z.infer<typeof resultSchema>

export const offerSchema = z.object({
  revision: z.number().int().positive().optional(),
  scheduledStart: iso.optional(),
  durationMinutes: z.number().int().positive().optional(),
  id,
  requestId: id,
  provider: z.object({
    name: short,
    rating: z.number().min(0).max(5).optional(),
    ratingCount: z.number().int().nonnegative().optional(),
    verified: z.boolean().default(false),
  }),
  price: z.number().nonnegative(),
  currency: z.string().length(3),
  priceKind: z.enum(['total', 'visit']),
  fees: z.array(z.object({ label: short, amount: z.number().nonnegative() })).default([]),
  /** السعر قبل التفاوض إن حصل تفاوض. */
  previousPrice: z.number().nonnegative().optional(),
  eta: short.optional(),
  distanceKm: z.number().nonnegative().optional(),
  warranty: short.optional(),
  included: z.array(short).max(12).default([]),
  excluded: z.array(short).max(12).default([]),
  terms: z.string().max(1000).optional(),
  validUntil: iso.optional(),
  receivedAt: iso,
  state: z.enum(['active', 'negotiating', 'accepted', 'rejected', 'expired', 'withdrawn']),
  saved: z.boolean().default(false),
})
export type Offer = z.infer<typeof offerSchema>

/** ما يلتزم به المستخدم في العرض. تغير أي منه يبطل ما وافق عليه. */
export const offerVersion = (offer: Offer) =>
  JSON.stringify([
    offer.price,
    offer.currency,
    offer.priceKind,
    offer.fees.map((fee) => [fee.label, fee.amount]),
    offer.eta,
    offer.warranty,
    offer.included,
    offer.excluded,
    offer.terms,
    offer.validUntil,
  ])

/** أي إجراء له أثر خارج المحادثة يمر بموافقة صريحة. */
export const approvalSchema = z.object({
  id,
  requestId: id,
  action: z.enum(['contact_provider', 'book', 'commit_payment', 'share_personal_data']),
  summary: z.string().max(500),
  /** كل ما سيخرج للطرف الآخر، بنصه. */
  shares: z.array(short).max(10),
  offerId: id.optional(),
  /** نسخة العرض التي أُنشئت عليها موافقة الحجز. */
  offerVersion: z.string().max(20_000).optional(),
  createdAt: iso,
  expiresAt: iso.optional(),
  state: z.enum(['pending', 'approved', 'declined', 'expired']),
})
export type Approval = z.infer<typeof approvalSchema>

export const appointmentSchema = z.object({
  id,
  requestId: id.optional(),
  title: short,
  start: iso,
  durationMin: z.number().int().positive().default(60),
  location: short.optional(),
  state: z.enum(['proposed', 'confirmed', 'reschedule_requested', 'cancelled', 'done']),
})
export type Appointment = z.infer<typeof appointmentSchema>

export const reminderSchema = z.object({
  id,
  requestId: id.optional(),
  note: short,
  due: iso,
  repeat: z.enum(['none', 'daily', 'weekly']).default('none'),
  /** server: يرسله تولاها. calendar: ملف يستورده المستخدم في تقويمه. */
  delivery: z.enum(['server', 'calendar']),
  state: z.enum(['scheduled', 'sent', 'cancelled', 'local_only']),
})
export type Reminder = z.infer<typeof reminderSchema>

export const memoryCategorySchema = z.enum([
  'preferred_name',
  'city',
  'language',
  'place',
  'preference',
  'budget',
  'device',
  'car',
  'occasion',
  'provider',
  'recurring',
])
export type MemoryCategory = z.infer<typeof memoryCategorySchema>
export const memoryItemSchema = z.object({
  id,
  category: memoryCategorySchema,
  value: z.string().trim().min(1).max(300),
  source: z.enum(['stated', 'confirmed', 'suggested']),
  updatedAt: iso,
})
export type MemoryItem = z.infer<typeof memoryItemSchema>

export const notificationTypeSchema = z.enum([
  'new_offer',
  'status_changed',
  'provider_reply',
  'approval_needed',
  'appointment_soon',
  'offer_expiring',
  'completed',
  'problem',
])
export type NotificationType = z.infer<typeof notificationTypeSchema>
export const notificationSchema = z.object({
  id,
  /** مفتاح منع التكرار بين القنوات، مثل offer:123 */
  dedupeKey: short,
  type: notificationTypeSchema,
  requestId: id,
  title: short,
  at: iso,
  read: z.boolean().default(false),
})
export type Notification = z.infer<typeof notificationSchema>

export const preferencesSchema = z.object({
  /** القناة الأساسية لكل تنبيه. قناة واحدة تمنع تكرار الإشعار. */
  notifyChannel: z.enum(['app', 'whatsapp', 'none']).default('app'),
  mutedTypes: z.array(notificationTypeSchema).default([]),
  memoryEnabled: z.boolean().default(false),
})
export type Preferences = z.infer<typeof preferencesSchema>

export const accountSchema = z.object({
  externalActions: z.boolean().optional(),
  id,
  /** حساب الجوال يحمل phoneMasked، وحساب البريد emailMasked. لا يربط أحدهما بالآخر تلقائيًا. */
  phoneMasked: z.string().max(24).optional(),
  emailMasked: z.string().max(120).optional(),
  verified: z.boolean(),
  name: short.optional(),
  city: short.optional(),
  hasWhatsAppHistory: z.boolean().default(false),
})
export type Account = z.infer<typeof accountSchema>

export const deviceSessionSchema = z.object({
  id,
  label: short,
  lastSeen: iso,
  current: z.boolean(),
})
export type DeviceSession = z.infer<typeof deviceSessionSchema>

export const snapshotSchema = z.object({
  protocol: z.literal(PROTOCOL_VERSION),
  revision: z.number().int().nonnegative(),
  account: accountSchema.nullable(),
  messages: z.array(messageSchema),
  requests: z.array(requestSchema),
  results: z.array(resultSchema),
  offers: z.array(offerSchema),
  approvals: z.array(approvalSchema),
  appointments: z.array(appointmentSchema),
  reminders: z.array(reminderSchema),
  memory: z.array(memoryItemSchema),
  notifications: z.array(notificationSchema),
  preferences: preferencesSchema,
  sessions: z.array(deviceSessionSchema),
})
export type Snapshot = z.infer<typeof snapshotSchema>

const base = { id: z.uuid() }
export const reportReasonSchema = z.enum(['offensive', 'unsafe', 'wrong', 'other'])
export type ReportReason = z.infer<typeof reportReasonSchema>

const quoteTag = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[\p{L}\p{M} ]+$/u)
export const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...base,
    type: z.literal('request.quotes'),
    requestId: id,
    city: quoteTag,
    service: quoteTag,
    need: z
      .string()
      .trim()
      .min(4)
      .max(400)
      .refine((s) => !/@|https?:|www\.|(?:\p{N}[\s().+-]*){7}/iu.test(s)),
    consent: z.literal(true),
  }),
  z.object({
    ...base,
    type: z.literal('message.send'),
    text: z.string().max(4000),
    attachments: z.array(attachmentSchema).max(10),
    requestId: z.string().optional(),
    replyTo: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('request.edit'),
    requestId: z.string(),
    detail: z.string().trim().min(1).max(4000),
  }),
  z.object({
    ...base,
    type: z.enum(['request.pause', 'request.resume', 'request.cancel']),
    requestId: z.string(),
  }),
  z.object({ ...base, type: z.literal('request.save'), requestId: z.string(), saved: z.boolean() }),
  z.object({
    ...base,
    type: z.literal('approval.decide'),
    approvalId: z.string(),
    approve: z.boolean(),
  }),
  z.object({
    ...base,
    type: z.literal('offer.action'),
    offerId: z.string(),
    /** accept لا يحجز: يولّد موافقة تعرض ما سيُشارك. */
    action: z.enum(['accept', 'reject', 'better', 'discount']),
    target: z.number().positive().optional(),
    /** offerVersion للعرض كما ظهر للمستخدم. لا يُنفَّذ على غيره. */
    seen: z.string().max(20_000).optional(),
  }),
  z.object({ ...base, type: z.literal('offer.save'), offerId: z.string(), saved: z.boolean() }),
  z.object({
    ...base,
    type: z.literal('request.budget'),
    requestId: z.string(),
    budget: z.number().positive().max(100_000_000),
  }),
  z.object({ ...base, type: z.literal('request.alternatives'), requestId: z.string() }),
  z.object({
    ...base,
    type: z.literal('appointment.reschedule'),
    appointmentId: z.string(),
    start: iso,
  }),
  z.object({ ...base, type: z.literal('appointment.cancel'), appointmentId: z.string() }),
  z.object({
    ...base,
    type: z.literal('reminder.create'),
    note: z.string().trim().min(1).max(160),
    due: iso,
    repeat: z.enum(['none', 'daily', 'weekly']),
    delivery: z.enum(['server', 'calendar']),
    requestId: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal('reminder.cancel'), reminderId: z.string() }),
  z.object({
    ...base,
    type: z.literal('memory.upsert'),
    itemId: z.string().optional(),
    category: memoryCategorySchema,
    value: z.string().trim().min(1).max(300),
  }),
  z.object({ ...base, type: z.literal('memory.delete'), itemId: z.string().optional() }),
  z.object({ ...base, type: z.literal('notification.read'), notificationId: z.string().optional() }),
  z.object({ ...base, type: z.literal('preferences.set'), preferences: preferencesSchema.partial() }),
  z.object({
    ...base,
    type: z.literal('account.profile'),
    name: short.optional(),
    city: short.optional(),
  }),
  z.object({ ...base, type: z.literal('session.revoke'), sessionId: z.string() }),
  /** إبلاغ عن رد من المساعد (شرط متجر لمحتوى الذكاء الاصطناعي). يصل لمن يراجع الردود. */
  z.object({
    ...base,
    type: z.literal('message.report'),
    messageId: z.string(),
    reason: reportReasonSchema,
  }),
  z.object({
    ...base,
    type: z.literal('rating.submit'),
    stars: z.number().int().min(1).max(5),
    comment: z.string().max(1000),
  }),
])
export type Command = z.infer<typeof commandSchema>
export type CommandInput = Command extends infer C ? (C extends Command ? Omit<C, 'id'> : never) : never

/** ربط الجوال: يولّد الخادم رمزًا يرسله المستخدم من رقمه على واتساب، فيثبت ملكيته دون SMS. */
export const linkStartSchema = z.object({
  linkId: id,
  code: z.string().min(4).max(64),
  waUrl: httpUrl,
  expiresAt: iso,
})
export type LinkStart = z.infer<typeof linkStartSchema>
export const linkStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('conflict') }),
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('expired') }),
  /** الجلسة تُثبّت بكوكي HttpOnly من الخادم؛ لا يصل أي رمز جلسة إلى JavaScript. */
  z.object({ state: z.literal('verified'), account: accountSchema }),
])
export type LinkStatus = z.infer<typeof linkStatusSchema>

/**
 * دخول البريد: رمز من ٦ أرقام صالح ١٠ دقائق، لمرة واحدة، و٥ محاولات.
 * إعادة الإرسال بعد دقيقة وتلغي الرمز السابق. الرد لا يكشف وجود الحساب.
 */
export const emailStartSchema = z.object({ challengeId: id, expiresAt: iso, resendAt: iso })
export type EmailStart = z.infer<typeof emailStartSchema>
export const emailVerifySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('verified'), account: accountSchema }),
  z.object({ state: z.literal('invalid'), attemptsLeft: z.number().int().nonnegative() }),
  z.object({ state: z.literal('expired') }),
  z.object({ state: z.literal('locked') }),
])
export type EmailVerify = z.infer<typeof emailVerifySchema>

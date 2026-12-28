import { CATEGORIES, CITIES } from '../lib/options.js'
import {
  ATTENTION, REQUEST_STATUSES, type AiCall, type AiOutcome, type Cost, type CostCategory, type Message, type MessageStatus,
  type Partner, type Priority, type RequestStatus, type ServiceRequest, type Staff, type Ticket, type User, ROLES,
} from '../../../../../shared/contracts/admin/index.js'

export const DAY = 86_400_000

/** Deterministic PRNG so demo screens and tests are reproducible. All data here is fictional. */
export function rng(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  const pick = <T,>(list: readonly T[]): T => list[int(0, list.length - 1)]!
  return { next, int, pick, chance: (p: number) => next() < p }
}

// Seven entries, Arabic the most common: the codes of shared/contracts/admin/languages.ts.
const LANGS = ['ar', 'ar', 'ar', 'en', 'ur', 'hi', 'bn'] as const
const DIALECTS = ['نجدي', 'حجازي', 'جنوبي', 'شرقاوي', 'فصحى'] as const
const NEEDS: Record<(typeof CATEGORIES)[number], string> = {
  'صيانة منزلية': 'أبي سباك يصلح تسريب في المطبخ', 'سيارات': 'أدور قطعة غيار لمكينة السيارة', 'نقل أثاث': 'أبي شركة تنقل عفش بين حيين',
  'تنظيف': 'تنظيف شقة قبل الاستلام', 'حجوزات': 'حجز استراحة لعشرين شخص', 'طباعة': 'طباعة ٥٠ تيشيرت بشعار', 'تكييف': 'المكيف ما يبرد', 'إلكترونيات': 'شاشة الجوال مكسورة',
}
const REASONS = [
  ['لا يوجد رد من الجهات منذ أكثر من ٢٤ ساعة', 'توسيع البحث لجهات أخرى'],
  ['فشل إرسال رسالة واتساب', 'التحقق من الرقم ثم إعادة المحاولة'],
  ['لم يفهم الذكاء الطلب بعد محاولتين', 'تولي الموظف المحادثة'],
  ['لا توجد جهة تغطي المدينة', 'إضافة شريك أو إبلاغ العميل'],
  ['انتهت نافذة الرد خلال ٢٤ ساعة', 'إرسال قالب معتمد'],
] as const
const PREFS = ['يفضّل الرسائل الصوتية', 'يفضّل المساء', 'الميزانية أولاً', 'الأقرب أولاً'] as const

export interface Db {
  users: User[]; partners: Partner[]; requests: ServiceRequest[]; messages: Message[]; aiCalls: AiCall[]
  tickets: Ticket[]; staff: Staff[]; costs: Cost[]
}

export interface SeedSize { users: number; partners: number; requests: number }

export function seed(now: number, size: SeedSize = { users: 1200, partners: 180, requests: 5000 }, seedValue = 7): Db {
  const r = rng(seedValue)
  // Skewed towards recent days so growth indicators have something to show.
  const past = (days: number) => now - Math.floor(r.next() ** 1.7 * days * DAY)

  const users: User[] = Array.from({ length: size.users }, (_, i) => {
    const createdAt = past(90)
    return {
      id: `U-${1000 + i}`, name: `عميل تجريبي ${i + 1}`, phone: `+9665${String(10_000_000 + i).slice(-8)}`,
      language: r.pick(LANGS), country: 'السعودية', city: r.pick(CITIES), createdAt,
      lastActiveAt: createdAt + Math.floor(r.next() * (now - createdAt)),
      status: r.chance(0.015) ? 'blocked' : r.chance(0.008) ? 'deletion_requested' : 'active',
      requests: 0, costUsd: 0, rating: r.chance(0.5) ? r.int(2, 5) : undefined, complaints: r.chance(0.05) ? r.int(1, 3) : 0,
      abuseFlags: r.chance(0.02) ? r.int(1, 4) : 0, preferences: r.chance(0.3) ? [r.pick(PREFS)] : [], version: 1,
    }
  })

  const partners: Partner[] = Array.from({ length: size.partners }, (_, i) => {
    const city = CITIES[Math.floor(r.next() ** 2 * CITIES.length)]!
    const status = r.chance(0.08) ? 'pending' : r.chance(0.05) ? 'suspended' : r.chance(0.02) ? 'rejected' : 'verified'
    return {
      id: `P-${100 + i}`, name: `جهة تجريبية ${i + 1}`, kind: r.chance(0.6) ? 'company' : 'individual', guest: r.chance(0.12), status,
      available: status === 'verified' && r.chance(0.7), city, coverage: [city, ...(r.chance(0.3) ? [r.pick(CITIES)] : [])],
      services: [r.pick(CATEGORIES), ...(r.chance(0.25) ? [r.pick(CATEGORIES)] : [])], branches: r.int(1, 4),
      responseRate: r.int(15, 99), acceptRate: r.int(20, 90), completionRate: r.int(50, 99), rating: r.int(25, 50) / 10,
      complaints: r.chance(0.15) ? r.int(1, 5) : 0, createdAt: past(180), lastResponseAt: past(20),
      suspendReason: status === 'suspended' ? 'شكاوى متكررة (تجريبي)' : undefined, version: 1,
    }
  })

  const staff: Staff[] = ROLES.map((role, i) => ({
    id: `S-${i + 1}`, name: `موظف تجريبي ${i + 1}`, email: `staff${i + 1}@example.test`, role,
    mfaEnrolled: true, invited: false, active: true, lastLoginAt: now - r.int(1, 200) * 3_600_000, version: 1,
  }))

  const requests: ServiceRequest[] = []
  const messages: Message[] = []
  const aiCalls: AiCall[] = []
  const userById = new Map(users.map((u) => [u.id, u]))

  for (let i = 0; i < size.requests; i++) {
    const user = users[Math.floor(r.next() * users.length)]!
    const createdAt = past(60)
    const age = now - createdAt
    const roll = r.next()
    let status: RequestStatus = roll < 0.62 ? 'completed' : roll < 0.71 ? 'cancelled' : roll < 0.76 ? 'stuck' : roll < 0.79 ? 'needs_human' : r.pick(REQUEST_STATUSES)
    if (age > 7 * DAY && !['completed', 'cancelled', 'stuck', 'needs_human'].includes(status)) status = 'completed'
    const category = r.pick(CATEGORIES)
    const attention = ATTENTION.includes(status)
    const [reason, action] = r.pick(REASONS)
    const completedAt = status === 'completed' ? Math.min(now, createdAt + r.int(1, 72) * 3_600_000) : undefined
    const priority: Priority = attention ? r.pick(['critical', 'high', 'high', 'normal'] as const) : 'normal'
    const id = `R-${10_000 + i}`
    const costUsd = r.int(5, 400) / 1000
    requests.push({
      id, userId: user.id, createdAt, updatedAt: completedAt ?? Math.min(now, createdAt + r.int(1, 48) * 60_000), completedAt, status, category,
      city: user.city, language: user.language, need: NEEDS[category], priority, version: 1, retries: 0,
      assigneeId: attention && r.chance(0.3) ? 'S-4' : undefined, firstResponseMs: r.int(900, 45_000),
      offersCount: ['completed', 'offers_received', 'negotiating', 'awaiting_approval', 'coordinated', 'in_progress'].includes(status) ? r.int(1, 4) : 0,
      costUsd, ...(attention ? { stuckReason: reason, suggestedAction: action, attentionSince: createdAt + 3_600_000 } : {}),
    })
    user.requests++
    user.costUsd += costUsd
    if (createdAt > user.lastActiveAt) user.lastActiveAt = createdAt
    if (createdAt < user.createdAt) user.createdAt = createdAt

    const out: MessageStatus = r.chance(0.03) ? 'failed' : r.pick(['accepted', 'sent', 'delivered', 'read', 'read', 'read'] as const)
    messages.push(
      { id: `M-${i}-in`, requestId: id, direction: 'in', channel: r.chance(0.04) ? 'voice' : 'whatsapp', status: 'received', at: createdAt, delayMs: 0, costUsd: 0 },
      {
        id: `M-${i}-out`, requestId: id, direction: 'out', channel: 'whatsapp', status: out, at: createdAt + 5_000, delayMs: r.int(200, 20_000), costUsd: 0.004,
        deliveredAt: out === 'delivered' || out === 'read' ? createdAt + 9_000 : undefined,
        failure: out === 'failed' ? r.pick(['خارج نافذة ٢٤ ساعة', 'رقم غير صالح', 'رفض المزود القالب']) : undefined,
      },
    )
    const o = r.next()
    const outcome: AiOutcome = o < 0.9 ? 'ok' : o < 0.935 ? 'not_understood' : o < 0.95 ? 'wrong_answer' : o < 0.957 ? 'unproven_claim' : o < 0.975 ? 'failed' : 'handoff'
    const promptVersion = age > 20 * DAY ? 'v1' : r.chance(0.8) ? 'v2' : 'v1'
    aiCalls.push({
      id: `A-${i}`, requestId: id, userId: user.id, at: createdAt + 1_000, model: 'gpt-4.1-mini', promptVersion, language: user.language,
      dialect: user.language === 'ar' ? r.pick(DIALECTS) : '-', tokensIn: r.int(1200, 3800), tokensOut: r.int(150, 700),
      costUsd: r.int(4, 30) / 10_000, latencyMs: r.int(600, 7000), outcome, userRating: r.chance(0.25) ? (outcome === 'ok' ? r.int(3, 5) : r.int(1, 3)) : undefined,
    })
    userById.get(user.id)!.costUsd = Math.round(user.costUsd * 1000) / 1000
  }

  const tickets: Ticket[] = Array.from({ length: Math.ceil(size.requests / 40) }, (_, i) => {
    const req = r.pick(requests)
    const createdAt = past(45)
    const status = r.pick(['open', 'pending', 'resolved', 'resolved'] as const)
    return {
      id: `T-${500 + i}`, kind: r.pick(['support', 'support', 'complaint', 'appeal'] as const), priority: r.pick(['critical', 'high', 'normal', 'normal', 'low'] as const),
      status, cause: r.pick(['تأخر الرد', 'سعر غير دقيق', 'لم تحضر الجهة', 'فهم خاطئ للطلب', 'استفسار']), subjectId: req.userId, requestId: req.id,
      assigneeId: r.chance(0.6) ? 'S-5' : undefined, createdAt, firstResponseAt: status === 'open' ? undefined : createdAt + r.int(5, 600) * 60_000,
      resolvedAt: status === 'resolved' ? createdAt + r.int(2, 90) * 3_600_000 : undefined, rating: status === 'resolved' && r.chance(0.6) ? r.int(1, 5) : undefined,
      version: 1, log: [{ at: createdAt, by: 'النظام', text: 'فُتحت التذكرة (بيانات تجريبية)' }],
    }
  })

  const costs: Cost[] = []
  const base: Record<CostCategory, number> = { openai: 4, whatsapp: 6, search: 2, calls: 0.5, hosting: 0.9 }
  for (let d = 89; d >= 0; d--)
    for (const category of Object.keys(base) as CostCategory[])
      costs.push({ id: `C-${d}-${category}`, at: now - d * DAY, category, amountUsd: Math.round(base[category] * (1.4 - d / 150) * (0.8 + r.next() * 0.4) * 100) / 100, basis: 'demo', source: 'مولّد البيانات التجريبية' })

  return { users, partners, requests, messages, aiCalls, tickets, staff, costs }
}

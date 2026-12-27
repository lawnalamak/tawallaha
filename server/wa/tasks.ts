import type { Profile, Preview, Invitation } from './network.js'
import type { Budget } from './prices.js'
import { languageHint } from './languages.js'

export const minute = 60_000
const hour = 60 * minute
export const windowMs = 24 * hour - minute
export interface Reminder {
  id: number
  due: number
  note: string
  language: string
}
export interface Offer {
  name: string
  price: number
  currency: string
  kind: 'total' | 'visit'
  slot: string
  nonce: string
  contact?: string
  guestId?: string
  previousPrice?: number
  submittedAt?: number
  withdrawn?: boolean
  coordinate?: boolean
  /** The partner portal's write key; absent for offers made in WhatsApp or on the web form. */
  portalKey?: string
}
export interface Collection {
  call?: import('./voice.js').CallState
  voiceReview?: { ticket: string; until: number }
  contacts?: string[]
  appointment?: import('./appointment.js').Appointment
  update?: string
  matches?: Preview
  invites?: Invitation[]
  budget?: Budget
  token: string
  expires: number
  offers: Offer[]
  summary: string
  notifyAt?: number
  checkAt?: number
  language: string
  /** Meta's time, in seconds, of the message that opened the link. */
  since?: number
  /** Meta's second of the budget now held, when a budget command set it. */
  budgetSince?: number
}
export const draftTtl = 15 * minute
export const linkTtl = 360 * minute
/** The question «cancel which request?», kept for the next message only. */
export interface CloseAsk {
  request: string
  at: number
  /** Meta's second of the message that was asked about. */
  stamp?: number
  until: number
  done?: boolean
}
export interface Tasks {
  guest?: { owner: string; ticket: string; code: string; until: number }
  calendars?: import('./calendar.js').CalendarFile[]
  profile?: Profile
  outreach?: number[]
  reminderSeq?: number
  reminders?: Reminder[]
  proposal?: {
    contacts?: string[]
    matches?: Preview
    budget?: Budget
    summary: string
    until: number
    language: string
    /** Meta's second of the message that made this text, and a label for this version of it. */
    since?: number
    rev?: string
    budgetSince?: number
  }
  /** Meta's second of the last close command: an earlier request must not reopen after it. */
  closedThrough?: number
  collection?: Collection
  closeAsk?: CloseAsk
  recipient?: string
  lastInbound?: number
}
const ar = {
  intro: 'أقدر أذكّرك بموعد قريب وأجمع لك عروض الأسعار عبر رابط تشاركه بنفسك.',
  example:
    'أرسل عروض الأسعار حتى لو صور، وأحسب لك الفرق مع الرسوم. أو قل «ذكرني بعد ١٠ دقائق أتصل بالمحل».',
  limit: 'ما أتواصل مع الجهات مباشرة ولا أحجز أو أدفع عنك.',
  reminder: 'تذكير',
  empty: 'ما عندك تذكيرات قادمة.',
  saved: 'ضبطت تذكيرك',
  cancelled: 'ألغيت التذكير.',
  times: 'بتوقيت الرياض',
  cancel: 'للإلغاء اكتب «ألغ التذكير رقم',
  invalid:
    'أحتاج وقتًا واضحًا ومهمة قصيرة خلال الـ٢٣ ساعة القادمة. مثال «ذكرني بعد ساعة أتصل بالمحل». للتذكيرات اكتب «تذكيراتي».',
  choose: 'اكتب رقم التذكير اللي تبي تلغيه. مثال «ألغ التذكير ٢».',
  full: 'عندك خمسة تذكيرات. ألغِ واحدًا قبل إضافة غيره.',
  ask: 'وش الخدمة أو المنتج والمدينة؟ اكتب مثلًا «اجمع لي عروض لنقل أثاث بالجبيل». لا تكتب رقمك أو عنوانك الدقيق أو ميزانيتك.',
  review: 'هذا النص اللي بيشوفه كل من معه الرابط',
  consent:
    'إذا يناسبك اكتب «اعتمد الرابط» لتفعيل استقبال العروض وتنبيهاتها لمدة ٦ ساعات. أنت ترسل الرابط لمن تختار. للتعديل اكتب «عدّل الطلب» ثم الوصف، أو «إلغاء الطلب».',
  none: 'ما عندك رابط نشط. اكتب «اجمع لي عروض» ثم وصف احتياجك.',
  link: 'رابط استقبال العروض',
  share:
    'أرسل الرابط لمن تختار، أو قل «دور لي جهات» للبحث عن مزوّدين. ما أرسلته لأحد. بنبّهك إذا وصل عرض.',
  close: 'للمقارنة اكتب «عروضي»، ولإيقاف الرابط والتنبيهات «إلغاء الطلب».',
  closed: 'أغلقت الطلب ومسحت عروضه وأوقفت التنبيهات.',
  pending: 'ما وصل عرض حتى الآن.',
  until: 'ينتهي',
  offers: 'العروض',
  total: 'سعر كامل',
  visit: 'كشف فقط',
  low: 'أقل سعر كامل',
  caution: 'العروض من أصحاب الرابط ولم نتحقق من هوياتهم. تأكد من التفاصيل قبل الاتفاق. ما تم أي حجز.',
  active: 'عندك رابط نشط. أغلقه أولًا بكتابة «إلغاء الطلب» إذا تبي تغيّر الوصف.',
  support: 'للدعم البشري راسل satrinstore@gmail.com',
}
const en: typeof ar = {
  intro: 'I can remind you about a task or collect quotes through a link you share.',
  example: 'Try “Remind me in 10 minutes to call” or “Get quotes for furniture moving in Jubail”.',
  limit: 'I cannot contact providers, book or pay on your behalf.',
  reminder: 'Reminder',
  empty: 'No upcoming reminders.',
  saved: 'Reminder scheduled',
  cancelled: 'Reminder cancelled.',
  times: 'Riyadh time',
  cancel: 'To cancel, type “Cancel reminder',
  invalid:
    'Please give a clear time within 23 hours and a short task. Try “Remind me in 10 minutes to call”. Type “My reminders” to list them.',
  choose: 'Specify which reminder, e.g. “Cancel reminder 2”.',
  full: 'You have five reminders. Cancel one before adding another.',
  ask: 'Type “Get quotes for” and a short description. Omit phone numbers, addresses and private budgets.',
  review: 'Anyone with the link will see this text',
  consent:
    'Reply “Approve link” to enable quotes and alerts for 6 hours. Share it yourself. To edit, type “Edit request” followed by the description, or “Cancel request”.',
  none: 'No active link. Try “Get quotes for furniture moving in Jubail”.',
  link: 'Quote link',
  share:
    'Share the link yourself or say “Find providers” to look for businesses. I have not sent it to anyone. I will notify you here when quotes arrive.',
  close: 'Type “My quotes” to compare, or “Cancel request” to close the link and stop alerts.',
  closed: 'Request closed, quotes erased and alerts stopped.',
  pending: 'No offers yet.',
  until: 'Expires',
  offers: 'Quotes',
  total: 'Total',
  visit: 'Visit only',
  low: 'Lowest total',
  caution:
    'Offers come from link holders. Verify identities and terms before agreeing. Nothing has been booked.',
  active: 'You have an active link. Type “Cancel request” before changing the description.',
  support: 'For human support email satrinstore@gmail.com',
}
export const copy = (language: string) => (language === 'ar' ? ar : en)
export const digits = (s: string) => s.replace(/[٠-٩۰-۹]/gu, (c) => String(c.charCodeAt(0) % 16))
export function clock(at: number) {
  return new Date(at + 3 * hour).toISOString().slice(0, 16).replace('T', ' · ')
}
/** Meta's second of the message that opened the request on screen; worked out for older records. */
export function openedAt({ collection: c, proposal: p }: Tasks) {
  if (c) return c.since ?? Math.floor((c.expires - linkTtl) / 1000)
  if (p) return p.since ?? Math.floor((p.until - draftTtl) / 1000)
}
/** Stamps are whole seconds: the same second is not proof that a message came after. */
export function predates(s: Tasks, stamp: number) {
  const opened = openedAt(s)
  return opened !== undefined && stamp <= opened
}
/** A reply sent before the preview was made cannot be approving it. */
export const unapprovable = (s: Tasks, stamp: number) =>
  predates(s, stamp) || (!!s.proposal && stamp < Math.floor((s.proposal.until - draftTtl) / 1000))
export function prune(s: Tasks, now: number) {
  if (s.guest && s.guest.until <= now) delete s.guest
  if (s.calendars) s.calendars = s.calendars.filter((c) => c.expires > now)
  if (s.profile) {
    if (s.profile.until <= now) delete s.profile.accountAccess
    if (s.profile.active && s.profile.active.expires <= now) delete s.profile.active
    if (!s.profile.active && s.profile.until <= now) delete s.profile
  }
  for (const r of [s.proposal, s.collection]) if (r?.matches && r.matches.until <= now) delete r.matches
  if (s.collection && s.collection.expires <= now) delete s.collection
  if (s.proposal && s.proposal.until <= now) delete s.proposal
  if (!s.collection && !s.reminders?.length) delete s.recipient
}
export const stopAlerts =
  /^(?:stop|unsubscribe|stop alerts|توقف|وقف|[أا]وقف التنبيهات|[إا]يقاف التنبيهات|[إا]لغاء التنبيهات)[.! ]*$/iu
export function stopTasks(s: Tasks) {
  delete s.guest
  delete s.profile
  delete s.collection
  delete s.proposal
  delete s.closeAsk
  delete s.calendars
  delete s.reminders
  delete s.recipient
}
export function wake(s: Tasks, expires: number) {
  return Math.min(
    expires,
    s.guest?.until ?? Infinity,
    s.proposal?.until ?? Infinity,
    s.profile?.active?.expires ?? s.profile?.until ?? Infinity,
    s.collection?.expires ?? Infinity,
    s.collection?.notifyAt ?? Infinity,
    s.collection?.appointment?.next ?? Infinity,
    s.collection?.checkAt ?? Infinity,
    s.collection?.call?.poll ?? Infinity,
    ...(s.calendars ?? []).map((c) => c.expires),
    ...(s.reminders ?? []).map((r) => r.due),
  )
}
export function parseTime(raw: string, now: number) {
  const s = digits(raw)
    .replace(/ذَ?كّ?رني/u, 'ذكرني')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  const relative = s.match(
    /^(?:ذكرني بعد|remind me in) (?:(\d{1,4}) )?(دقيقة|دقيقه|دقيقتين|دقايق|دقائق|ساعة|ساعه|ساعتين|ساعات|نص ساعة|نصف ساعة|ربع ساعة|minutes?|mins?|hours?|hrs?) (.+)$/u,
  )
  if (relative) {
    const [, n, unit] = relative
    if (n && /تين|نص|نصف|ربع/.test(unit)) return
    const count = Number(n ?? (unit.endsWith('تين') ? 2 : 1))
    const factor = /^(نص|نصف)/.test(unit)
      ? 30
      : unit.startsWith('ربع')
        ? 15
        : /ساع|^h/.test(unit)
          ? 60
          : 1
    return { due: now + count * factor * minute, note: relative[3] }
  }
  const fixed = s.match(
    /^(?:ذكرني (?:الساعة|الساعه)|remind me at) (\d{1,2})(?::(\d{2}))?\s*(صباحًا|صباحا|الصبح|صباح|المساء|مساءً|مساء|مساءا|ص|م|am|pm)? (.+)$/u,
  )
  if (!fixed) return
  let h = Number(fixed[1])
  const m = Number(fixed[2] ?? 0)
  if (
    h > 23 ||
    m > 59 ||
    (!fixed[3] && h >= 1 && h <= 12 && !fixed[2]) ||
    (fixed[3] && (h < 1 || h > 12))
  )
    return
  if (fixed[3]) h = (h % 12) + (/^(م|الم|pm)/.test(fixed[3]) ? 12 : 0)
  const d = new Date(now + 3 * hour)
  d.setUTCHours(h, m, 0, 0)
  const time = d.getTime() - 3 * hour
  return { due: time <= now ? time + 24 * hour : time, note: fixed[4] }
}
export function reminderCommand(s: Tasks, text: string, now: number) {
  const raw = digits(text)
    .replace(/^ذكّرني/u, 'ذكرني')
    .trim()
  const language = languageHint(text)
  const m = copy(language)
  const list = s.reminders ?? []
  if (/^(?:تذكيراتي|وش تذكيراتي|اعرض تذكيراتي|my reminders|list reminders)[؟?]?$/iu.test(raw))
    return list.length
      ? list.map((r) => '#' + r.id + ' · ' + clock(r.due) + ' · ' + r.note).join('\n') + '\n' + m.times
      : m.empty
  const cancel = raw.match(
    /^(?:[اأ]لغ[يِ]? (?:ال)?تذكير|الغاء التذكير|إلغاء التذكير|cancel reminder)(?: (?:رقم )?#?(\d+))?$/iu,
  )
  if (cancel) {
    if (!list.length) return m.empty
    const target = cancel[1]
      ? list.find((r) => r.id === Number(cancel[1]))
      : list.length === 1
        ? list[0]
        : null
    if (!target) return m.choose
    s.reminders = list.filter((r) => r !== target)
    return m.cancelled
  }
  if (!/^(?:ذكرني|remind me)(?: |$)/iu.test(raw)) return
  if (raw.length > 240) return m.invalid
  const original = text.trim().replace(/\s+/g, ' ')
  const trailing = original.match(
    /^(ذكّ?رني|remind me) (?!(?:بعد|in|الساعة|الساعه|at) )(.+?) (بعد|in|الساعة|الساعه|at) (.{1,22})$/iu,
  )
  const parsed = trailing
    ? parseTime([trailing[1], trailing[3], trailing[4], trailing[2]].join(' '), now)
    : parseTime(raw, now)
  const due = parsed?.due
  if (
    !due ||
    !parsed ||
    !/\p{L}/u.test(parsed.note) ||
    due <= now ||
    due > now + 23 * hour ||
    (s.lastInbound !== undefined && due >= s.lastInbound * 1000 + windowMs) ||
    (trailing && parsed.note.length !== trailing[2].length) ||
    /كل يوم|يومي[اً]*|every |daily|tomorrow|بكر[ةه]|غدا|غدًا|بعد غد|كل أسبوع|https?:|(?:\d[ -]*){7}/iu.test(
      raw,
    )
  )
    return m.invalid
  if (list.length >= 5) return m.full
  const id = (s.reminderSeq ?? 0) + 1
  s.reminderSeq = id
  const note = trailing?.[2] ?? original.slice(-parsed.note.length)
  s.reminders = [...list, { id, due, note, language }].sort((a, b) => a.due - b.due)
  return (
    m.saved +
    ' #' +
    id +
    ' · ' +
    clock(due) +
    ' ' +
    m.times +
    '\n' +
    note +
    '\n' +
    m.cancel +
    ' ' +
    id +
    (language === 'ar' ? '»' : '”')
  )
}

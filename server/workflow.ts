import { randomUUID } from 'node:crypto'
import type { Draft, Job, Offer } from '../shared/model.js'
import { providers, type Command } from './contracts.js'
import { parseIntake, hideContact } from './intake.js'
import { ApiError, type RecordJob } from './store.js'

const conflict = 'تغيّرت حالة الطلب أو العرض. راجع آخر تحديث ثم حاول مجددًا'
function check(value: unknown): asserts value {
  if (!value) throw new ApiError(409, conflict)
}

function event(job: RecordJob, at: string, text: string, audience = '*') {
  job.events.push({ at, text, audience })
}

export function createJob(input: Draft, now: Date, recipients: string[]): RecordJob {
  const { draft, danger, question } = parseIntake('', input, now)
  if (danger) throw new ApiError(422, danger)
  if (question) throw new ApiError(422, question)
  if (!draft.area || !draft.details || !draft.when) {
    throw new ApiError(422, 'أكمل الحي والوقت ووصف الخدمة دون بيانات الاتصال')
  }
  const eligible = providers.filter((p) => p.category === draft.category).map((p) => p.id)
  const invited = recipients
  if (new Set(invited).size !== invited.length || invited.some((id) => !eligible.includes(id))) {
    throw new ApiError(422, 'اختر مزوّدين مختلفين من نفس الخدمة')
  }
  const createdAt = now.toISOString()
  const job: RecordJob = {
    id: randomUUID(),
    draft,
    createdAt,
    providers: invited,
    declined: [],
    offers: [],
    events: [],
    status: invited.length ? 'searching' : 'unavailable',
  }
  event(job, createdAt, 'اعتمد العميل الطلب وبدأ البحث عن مزوّد')
  return job
}

const live = (offer: Offer) => offer.state === 'active' || offer.state === 'negotiating'
const open = (job: RecordJob) => job.status === 'searching' || job.status === 'offers'

function resumeSearch(job: RecordJob) {
  job.selectedId = null
  if (job.offers.some(live)) job.status = 'offers'
  else job.status = job.providers.every((id) => job.declined.includes(id)) ? 'unavailable' : 'searching'
}

// Project expiry when reading, then persist it in the same transaction as the next write.
// No background timer can expire an already confirmed appointment.
function expireOffers(job: RecordJob, now: Date) {
  if (!open(job) && job.status !== 'pending') return
  for (const offer of job.offers) {
    if (!live(offer) || !offer.expiresAt || Date.parse(offer.expiresAt) > now.getTime()) continue
    offer.state = 'expired'
    event(job, offer.expiresAt, 'انتهت صلاحية العرض', offer.providerId)
    if (job.selectedId === offer.id) job.selectedId = null
  }
  if (!job.selectedId) resumeSearch(job)
}

function customerAction(job: RecordJob, cmd: Command, at: string) {
  const selected = job.offers.find((o) => o.id === job.selectedId)
  switch (cmd.action) {
    case 'negotiate':
    case 'select': {
      const offer = job.offers.find((o) => o.id === cmd.offerId)
      check(open(job) && offer?.state === 'active')
      if (cmd.action === 'negotiate') {
        offer.state = 'negotiating'
        event(job, at, 'طلب العميل تحسين العرض', offer.providerId)
      } else {
        job.selectedId = offer.id
        job.status = 'pending'
        event(job, at, 'اختار العميل العرض وينتظر تأكيد المزوّد', offer.providerId)
      }
      return
    }
    case 'complete':
      check(job.status === 'review' && selected)
      job.status = 'completed'
      event(job, at, 'أكّد العميل اكتمال الخدمة', selected.providerId)
      return
    case 'dispute':
      check((job.status === 'working' || job.status === 'review') && selected)
      job.status = 'disputed'
      event(job, at, 'اعترض العميل على التنفيذ', selected.providerId)
      return
    case 'cancel':
      check(open(job) || job.status === 'pending' || job.status === 'confirmed')
      job.status = 'cancelled'
      event(job, at, 'ألغى العميل الطلب')
      return
    default:
      throw new ApiError(403, 'هذا الإجراء متاح للمزوّد فقط')
  }
}

export function apply(job: RecordJob, cmd: Command, now: Date) {
  expireOffers(job, now)
  const at = now.toISOString()
  const { actor, action } = cmd
  if (actor === 'customer') return customerAction(job, cmd, at)
  const provider = providers.find((p) => p.id === actor)
  if (!provider || !job.providers.includes(actor)) throw new ApiError(403, 'الطلب غير متاح لهذا الحساب')
  check(!job.declined.includes(actor))
  const own = job.offers.find((o) => o.providerId === actor && live(o))
  if ('offerId' in cmd && cmd.offerId && own?.id !== cmd.offerId) throw new ApiError(409, conflict)
  const selected = own && job.selectedId === own.id
  const note = (text: string) => event(job, at, provider.name + ' · ' + text, actor)
  switch (action) {
    case 'offer': {
      check(open(job) && (!own || own.state === 'negotiating'))
      const slot = hideContact(cmd.slot)
      const terms = hideContact(cmd.terms)
      if (!slot || !terms) throw new ApiError(422, 'اكتب الموعد والشروط دون بيانات الاتصال')
      if (own) own.state = 'superseded'
      job.offers.push({
        id: randomUUID(),
        providerId: actor,
        state: 'active',
        expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
        slot,
        terms,
        price: cmd.price,
        kind: cmd.kind,
      })
      job.status = 'offers'
      const kind = cmd.kind === 'visit' ? 'زيارة فقط' : 'السعر الكامل'
      const title = own ? 'أرسل عرضًا معدّلًا' : 'قدّم عرضًا'
      note([title, kind, cmd.price + ' ر.س', slot].join(' · '))
      return
    }
    case 'decline':
      check(open(job) && !own)
      job.declined.push(actor)
      resumeSearch(job)
      note('اعتذر عن الطلب')
      return
    case 'withdraw':
      check(own && (open(job) || (selected && job.status === 'pending')))
      own.state = 'withdrawn'
      job.declined.push(actor)
      resumeSearch(job)
      note('سحب العرض')
      return
    case 'confirm':
      check(selected && job.status === 'pending')
      job.status = 'confirmed'
      note('أكّد الموعد')
      return
    case 'start':
      check(selected && job.status === 'confirmed')
      job.status = 'working'
      note('بدأ تنفيذ الخدمة')
      return
    case 'finish':
      check(selected && job.status === 'working')
      job.status = 'review'
      note('أنهى التنفيذ وينتظر مراجعة العميل')
      return
    default:
      throw new ApiError(403, 'هذا الإجراء متاح للعميل فقط')
  }
}

// Only the local demo lets the user switch identities. This is not authentication.
export function visibleJob(job: RecordJob, actor: string, now: Date): Job | null {
  expireOffers(job, now)
  const full = actor === 'customer' || actor === 'ops'
  const events = job.events
    .filter((e) => full || e.audience === '*' || e.audience === actor)
    .map(({ at, text }) => ({ at, text }))
  if (actor === 'customer') return { ...job, events }
  const { category, area, when, details, urgent } = job.draft
  const draft = { category, area, when, details, urgent }
  if (actor === 'ops') return { ...job, draft, events }
  if (!job.providers.includes(actor)) return null
  const offers = job.offers.filter((o) => o.providerId === actor)
  if (job.selectedId && !offers.some((o) => o.id === job.selectedId)) return null
  return {
    ...job,
    draft,
    providers: [actor],
    status: open(job) && !offers.some(live) ? 'searching' : job.status,
    declined: job.declined.filter((id) => id === actor),
    offers,
    events,
  }
}

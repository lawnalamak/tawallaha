import { Snowflake, Printer, Truck, ChevronLeft, ClipboardList } from 'lucide-react'
import type { Action, Draft, Job, Offer, Status } from '../shared/model'

export const services = {
  ac: {
    title: 'صيانة المكيفات',
    Icon: Snowflake,
    hint: 'المكيف ما يبرّد؟',
    sample: 'مكيف سبليت ما يبرد في الفناتير اليوم بعد المغرب، ما أبي اتصالات',
  },
  print: {
    title: 'الطباعة',
    Icon: Printer,
    hint: 'اطلب نسخ أو ملازم',
    sample: 'أبي طباعة ٥٠ نسخة A4 ملون في الدفي بكرة الصباح',
  },
  tow: {
    title: 'نقل السيارات',
    Icon: Truck,
    hint: 'اطلب سطحة لسيارتك',
    sample: 'أحتاج سطحة لسيارتي من الحويلات إلى الفناتير الآن',
  },
}

export const stages: Record<Status, string> = {
  searching: 'بانتظار العروض',
  offers: 'مراجعة العروض',
  pending: 'بانتظار التأكيد',
  confirmed: 'موعد مؤكّد',
  working: 'قيد التنفيذ',
  review: 'بانتظار استلامك',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  disputed: 'اعتراض مفتوح',
  unavailable: 'تعذّر التوفير',
}
export const closed = (j: Job) =>
  ['completed', 'cancelled', 'unavailable', 'disputed'].includes(j.status)
export const active = (o: Offer) => o.state === 'active' || o.state === 'negotiating'
export const reference = (j: Job) => '#' + j.id.slice(0, 8).toUpperCase()
export const date = (s: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Riyadh',
  }).format(new Date(s))
export type Command = { action: Action; offerId?: string } & Partial<
  Pick<Offer, 'price' | 'slot' | 'terms' | 'kind'>
>
export type Write = (value: { draft: Draft; recipients: string[] } | Command) => Promise<void>

export async function api<T>(url: string, body?: object): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/' + url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      ...(body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    })
  } catch {
    throw new Error('تعذّر الاتصال بالخادم المحلي. حاول مرة أخرى.')
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw new Error(result?.error || 'تعذّر تنفيذ العملية. حدّث الصفحة.')
  return result
}

export function ServiceIcon({ category }: { category: keyof typeof services }) {
  const Icon = services[category].Icon
  return (
    <span className={'tile ' + category}>
      <Icon size={25} />
    </span>
  )
}
export function List({ jobs, empty = 'طلباتك بتظهر هنا' }: { jobs: Job[]; empty?: string }) {
  if (!jobs.length)
    return (
      <div className="empty row">
        <ClipboardList size={26} />
        {empty}
      </div>
    )
  return (
    <div className="stack">
      {jobs.map((j) => (
        <a key={j.id} href={'#job/' + j.id} className="panel job row">
          <ServiceIcon category={j.draft.category!} />
          <div className="grow">
            <strong>
              {services[j.draft.category!].title} · {j.draft.area}
            </strong>
            <small>
              {j.draft.when} · <bdi className="ref">{reference(j)}</bdi>
            </small>
          </div>
          <span className={'badge ' + j.status}>{stages[j.status]}</span>
          <ChevronLeft size={18} />
        </a>
      ))}
    </div>
  )
}

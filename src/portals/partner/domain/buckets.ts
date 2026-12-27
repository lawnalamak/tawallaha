import {
  BUCKETS,
  type Bucket,
  type PartnerRequest,
  type Sort,
} from '../../../../shared/contracts/partner'

export function isLate(r: PartnerRequest, now: number) {
  if (!r.appointment) return false
  const start = Date.parse(r.appointment.startsAt)
  if (r.state === 'scheduled') return start + 15 * 60_000 < now
  if (r.state === 'in_progress') return start + r.appointment.durationMinutes * 60_000 < now
  return false
}

const inBucket: Record<Exclude<Bucket, 'all' | 'late'>, PartnerRequest['state'][]> = {
  new: ['new'],
  awaiting_reply: ['new', 'open', 'negotiating', 'awaiting_approval', 'disputed'],
  offers: ['offered', 'negotiating'],
  negotiating: ['negotiating'],
  awaiting_approval: ['awaiting_approval'],
  appointments: ['scheduled'],
  in_progress: ['in_progress', 'disputed'],
  awaiting_customer: ['awaiting_customer'],
  completed: ['completed'],
  cancelled: ['cancelled', 'declined', 'closed'],
  expired: ['expired'],
}

export function matchesBucket(r: PartnerRequest, bucket: Bucket, now: number) {
  if (bucket === 'all') return true
  if (bucket === 'late') return isLate(r, now)
  return inBucket[bucket].includes(r.state)
}

export function countBuckets(requests: PartnerRequest[], now: number) {
  return Object.fromEntries(
    BUCKETS.map((b) => [b, requests.filter((r) => matchesBucket(r, b, now)).length]),
  ) as Record<Bucket, number>
}

/** Arabic-insensitive folding so "الرياض" matches "رياض" spellings with hamza or ta marbuta. */
export const fold = (value: string) =>
  value
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))

export function matchesSearch(r: PartnerRequest, search: string) {
  const needle = fold(search.trim())
  if (!needle) return true
  return fold(
    [r.reference, r.title, r.need, r.category, r.area.city, r.area.district].join(' '),
  ).includes(needle)
}

export function sortRequests(requests: PartnerRequest[], sort: Sort) {
  const far = Number.MAX_SAFE_INTEGER
  const open = new Set(['new', 'open', 'negotiating', 'awaiting_approval'])
  const key: Record<Sort, (r: PartnerRequest) => number> = {
    deadline: (r) => (open.has(r.state) ? Date.parse(r.respondBy) : far),
    newest: (r) => -Date.parse(r.receivedAt),
    updated: (r) => -Date.parse(r.updatedAt),
    appointment: (r) => (r.appointment ? Date.parse(r.appointment.startsAt) : far),
  }
  return [...requests].sort(
    (a, b) => key[sort](a) - key[sort](b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  )
}

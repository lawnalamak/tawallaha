import type { Currency, Dashboard, PartnerRequest } from '../../../../shared/contracts/partner'
import { countBuckets, isLate, sortRequests } from './buckets'
import { offerTotal } from './machine'

/** A rate over fewer than this many cases says nothing, so none is shown. */
export const MIN_SAMPLE = 3

const responded = (r: PartnerRequest) =>
  r.events.some(
    (e) => e.by === 'partner' && ['offer_sent', 'declined', 'clarification_asked'].includes(e.type),
  )

/** A request whose record keeps no history counts towards no rate or total: what came before is gone. */
const withHistory = (requests: PartnerRequest[]) => requests.filter((r) => r.events.length > 0)

export function rates(all: PartnerRequest[]) {
  const requests = withHistory(all)
  const answerable = requests.filter((r) => responded(r) || r.state === 'expired')
  const decided = requests.filter((r) =>
    r.offers.some((o) => o.state === 'accepted' || o.state === 'not_selected'),
  )
  const won = decided.filter((r) => r.offers.some((o) => o.state === 'accepted'))
  const rate = (part: number, whole: number) => (whole < MIN_SAMPLE ? null : part / whole)
  return {
    responseRate: rate(answerable.filter(responded).length, answerable.length),
    winRate: rate(won.length, decided.length),
  }
}

/** Only work the customer confirmed counts, and only full prices (not inspection fees). */
export function confirmedValue(requests: PartnerRequest[]) {
  const totals = new Map<Currency, number>()
  for (const r of withHistory(requests)) {
    const accepted = r.offers.find((o) => o.state === 'accepted')
    if (r.state !== 'completed' || !accepted || accepted.kind !== 'total') continue
    totals.set(accepted.currency, (totals.get(accepted.currency) ?? 0) + offerTotal(accepted))
  }
  return [...totals].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
}

export function dashboardOf(requests: PartnerRequest[], now: number): Dashboard {
  const urgent: Dashboard['urgent'] = []
  for (const r of sortRequests(requests, 'deadline')) {
    const reason = isLate(r, now)
      ? 'late'
      : r.state === 'disputed'
        ? 'dispute'
        : r.state === 'awaiting_approval'
          ? 'approval'
          : r.state === 'negotiating'
            ? 'discount'
            : r.state === 'new'
              ? 'new'
              : r.state === 'open'
                ? 'deadline'
                : null
    if (!reason) continue
    // Show the moment that matters for this reason: the deadline, the visit, or since when.
    const at =
      reason === 'late' || reason === 'approval'
        ? (r.appointment?.startsAt ?? r.updatedAt)
        : reason === 'discount' || reason === 'dispute'
          ? r.updatedAt
          : r.respondBy
    urgent.push({ requestId: r.id, reference: r.reference, title: r.title, reason, at })
  }
  const weight = { dispute: 0, late: 1, approval: 2, discount: 3, new: 4, deadline: 4 }
  urgent.sort((a, b) => weight[a.reason] - weight[b.reason] || Date.parse(a.at) - Date.parse(b.at))
  return {
    counts: countBuckets(requests, now),
    ...rates(requests),
    confirmedValue: confirmedValue(requests),
    urgent: urgent.slice(0, 6),
    upcoming: sortRequests(
      requests.filter((r) => r.state === 'scheduled' && r.appointment && !isLate(r, now)),
      'appointment',
    ).slice(0, 5),
  }
}

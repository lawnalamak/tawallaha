/**
 * A fixed keyword rule that stands in for the intelligence engine in the preview, so the approval
 * screens can be exercised. It is not a model and every result is labelled 'rules-preview'.
 */
import type { Escalation, PartnerRequest, Suggestion } from '../../../../../shared/contracts/partner'
import type { SimBusiness } from './types'
import { fold } from '../../domain/buckets'
import { iso, nextId } from './seed'

export function previewSuggestion(ws: SimBusiness, request: PartnerRequest, now: number): Suggestion {
  const words = fold(`${request.title} ${request.need}`)
  const score = (name: string) =>
    fold(name)
      .split(' ')
      .filter((w) => w.length > 2 && words.includes(w)).length
  const match = ws.services
    .filter((s) => s.active && score(s.name) > 0)
    .sort((a, b) => score(b.name) - score(a.name))[0]
  const escalations: Escalation[] = []
  if (!match) escalations.push('unknown_service')
  if (match && match.price < ws.assistant.minOrderValue) escalations.push('below_min_price')
  if (!ws.business.coverage.some((c) => fold(c.city) === fold(request.area.city)))
    escalations.push('out_of_area')
  if (request.discountRequest && !request.discountRequest.answered)
    escalations.push('discount_over_limit')
  if (request.state === 'disputed') escalations.push('complaint')
  if (request.attachments.length) escalations.push('attachment')
  const reply = match
    ? `أهلًا، نقدر ننفذ «${request.title}». السعر ${match.price} ${match.currency} (${match.unit || 'للخدمة'}). ${ws.assistant.availabilityNote}`.trim()
    : `أهلًا، وصلنا طلبكم «${request.title}». نحتاج تفاصيل أكثر قبل تحديد السعر.`
  return {
    id: nextId('sg'),
    requestId: request.id,
    reply: reply.slice(0, 600),
    price: match?.price ?? null,
    escalations,
    state: 'pending',
    at: iso(now),
    source: 'rules-preview',
  }
}

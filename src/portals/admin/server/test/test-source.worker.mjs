/**
 * A test source, not a product reader: it answers the read contract (docs/portals/admin/READ_BINDING.md) with one
 * invented request, its offers and the company that made one of them. `/?gen=b` swaps in a second set, as a source
 * that was replaced would hold; `/?gen=down` makes it fail.
 */
import { WorkerEntrypoint } from 'cloudflare:workers'
import { page, requestFigures, userFigures } from '../../../../../ops/admin/stand-in.mjs'

export const SETS = {
  a: {
    request: 'rq_' + 'aaaa'.repeat(6), user: 'us_' + 'aaaa'.repeat(6), partner: 'pt_' + 'aaaa'.repeat(6),
    company: 'شركة الاختبار الأولى', person: 'PRIVATE-PERSON-A', price: 350,
  },
  b: {
    request: 'rq_' + 'bbbb'.repeat(6), user: 'us_' + 'bbbb'.repeat(6), partner: 'pt_' + 'bbbb'.repeat(6),
    company: 'شركة الاختبار الثانية', person: 'PRIVATE-PERSON-B', price: 975,
  },
}

let gen = 'a'

function answer(path) {
  const set = SETS[gen]
  const now = Date.now()
  if (path === '/v1/index') return { separate: false }
  if (path === '/v1/requests/query')
    return page([{ id: set.request, userId: set.user, status: 'offers_received', offersCount: 2, city: 'الرياض', category: 'plumbing', createdAt: now - 1000 }])
  if (path === '/v1/requests/figures') return requestFigures()
  if (path === '/v1/users/query') return page([{ id: set.user, createdAt: now - 1000 }])
  if (path === '/v1/users/figures') return userFigures()
  if (path === '/v1/partners')
    return {
      rows: [{ id: set.partner, name: set.company, kind: 'company', status: 'verified', available: true, city: 'الرياض', services: ['plumbing'] }],
      asOf: now, since: 0,
    }
  if (path === '/v1/requests/' + set.request)
    return {
      contacts: [{ partnerId: set.partner, partnerName: set.company, partnerKind: 'company', status: 'read', at: now }],
      offers: [
        { partnerName: set.company, partnerKind: 'company', price: set.price, currency: 'SAR', kind: 'total', at: now },
        { partnerName: set.person, partnerKind: 'individual', price: set.price + 50, currency: 'SAR', kind: 'total', at: now },
      ],
      approvals: [{ decision: 'pending', what: 'العرض الأول', at: now }],
      appointments: [],
    }
}

export class AdminRead extends WorkerEntrypoint {
  fetch(request) {
    if (gen === 'down') return new Response(null, { status: 503 })
    const body = answer(new URL(request.url).pathname)
    return body ? Response.json(body) : new Response(null, { status: 404 })
  }
}

export default {
  fetch(request) {
    gen = new URL(request.url).searchParams.get('gen')
    return new Response(null, { status: 204 })
  },
}

import { phoneOrigin, signature, validKey } from '../../shared/phone-transport'
import type { ObjectStorage } from './durable-store'
import type { BusinessRecord } from './store'
import { hmac } from './secrets'

const unavailable = () => new Response(null, { status: 503 })
const headers = { 'cache-control': 'no-store' }

// Private service binding only. Never project contacts, personal names, employee or login records.
export async function directory(storage: ObjectStorage, secret?: string) {
  if (!secret || secret.length < 32) return unavailable()
  const options = { prefix: 'business:', limit: 501 }
  const records = await storage.list<BusinessRecord>(options)
  const visible = [...records.values()].slice(0, 500).filter(r => !r.dataDeletionRequestedAt)
  const rows = await Promise.all(visible.map(async ({ business: b, branches }) => {
    const key = await hmac(secret, 'admin-partner-v1:' + b.id)
    const company = b.type === 'company' || b.type === 'establishment'
    return {
      id: 'pt_' + key.slice(0, 20).replace(/[0-9]/g, n => String.fromCharCode(103 + Number(n))),
      kind: company ? 'company' : 'individual',
      name: company ? b.name : undefined,
      status: b.verification.state === 'unverified' ? 'pending' : b.verification.state,
      available: Boolean(b.receiving && b.consentAt),
      city: b.coverage[0]?.city,
      coverage: [...new Set(b.coverage.map(c => c.city))],
      services: b.fields,
      branches: branches.length,
      rating: b.rating.count ? b.rating.average : undefined,
    }
  }))
  return Response.json({ rows, asOf: Date.now(), partial: records.size > 500 }, { headers })
}

// Fixed destination, read-only purpose and short freshness window, separate from OTP proofs.
export async function activity(secret?: string) {
  if (!validKey(secret)) return unavailable()
  const at = String(Date.now())
  const nonce = crypto.randomUUID()
  const auth = await signature(secret, ['tawallaha-admin-activity-v1', at, nonce].join('\n'))
  try {
    const response = await fetch(phoneOrigin + '/bridge/admin/activity', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5500),
      headers: { 'x-tw-time': at, 'x-tw-nonce': nonce, 'x-tw-auth': auth },
    })
    if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json'))
      return unavailable()
    return Response.json(await response.json(), { headers })
  } catch {
    return unavailable()
  }
}

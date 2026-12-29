import { phoneOrigin, signature, validKey } from '../../shared/phone-transport'
import type { ObjectStorage } from './durable-store'
import type { BusinessRecord } from './store'
import { hmac } from './secrets'

const unavailable = () => new Response(null, { status: 503 })
const headers = { 'cache-control': 'no-store' }

// Private service binding only. Bulk reads are masked. Single contact lookups go through the audited admin action.
export async function directory(storage: ObjectStorage, secret?: string, contact?: string, phoneKey?: string) {
  if (contact !== undefined && !/^pt_[a-p]{20}$/.test(contact)) return unavailable()
  if (!secret || secret.length < 32) return unavailable()
  const options = { prefix: 'business:', limit: 501 }
  const records = await storage.list<BusinessRecord>(options)
  const visible = [...records.values()].slice(0, 500).filter(r => !r.dataDeletionRequestedAt)
  const rows = await Promise.all(visible.map(async ({ business: b, branches }) => {
    const key = await hmac(secret, 'admin-partner-v1:' + b.id)
    const id = 'pt_' + key.slice(0, 20).replace(/[0-9]/g, n => String.fromCharCode(103 + Number(n)))
    const phone = (b.contacts?.whatsapp || '').replace(/^\+/, '')
    const valid = /^[1-9]\d{6,14}$/.test(phone)
    if (contact) return contact === id ? { name: b.name, phone: valid ? '+' + phone : '' } : undefined
    const company = b.type === 'company' || b.type === 'establishment'
    return {
      id, phone: valid ? '•••• ' + phone.slice(-4) : undefined,
      match: valid && validKey(phoneKey) ? await signature(phoneKey, 'admin-code-v1/phone/' + phone) : undefined,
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
  if (contact) {
    const person = rows.find(Boolean)
    return person ? Response.json(person, { headers }) : new Response(null, { status: 404 })
  }
  return Response.json({ rows, asOf: Date.now(), partial: records.size > 500 }, { headers })
}

// Fixed destination, read-only purpose and short freshness window, separate from OTP proofs.
export async function activity(secret?: string, contact?: string) {
  if (contact !== undefined && !/^wa_[a-p]{20}$/.test(contact)) return unavailable()
  if (!validKey(secret)) return unavailable()
  const at = String(Date.now())
  const nonce = crypto.randomUUID()
  const auth = await signature(secret, [contact ? 'tawallaha-admin-contact-v1/' + contact : 'tawallaha-admin-activity-v1', at, nonce].join('\n'))
  try {
    const response = await fetch(phoneOrigin + '/bridge/admin/activity', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5500),
      headers: { 'x-tw-time': at, 'x-tw-nonce': nonce, 'x-tw-auth': auth, ...(contact ? { 'x-tw-contact': contact } : {}) },
    })
    if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json'))
      return unavailable()
    return Response.json(await response.json(), { headers })
  } catch {
    return unavailable()
  }
}

// One partner at a time. No phone in a URL or log, no credentials from a browser.
export async function lastProof(storage: ObjectStorage, secret: string | undefined, phoneKey: string | undefined, id: string) {
  if (!validKey(phoneKey) || !/^pt_[a-p]{20}$/.test(id)) return unavailable()
  const profile = await directory(storage, secret, id)
  if (!profile.ok) return profile
  const { phone } = await profile.json() as { phone: string }
  if (!phone) return Response.json({}, { headers })
  const digits = phone.slice(1)
  const at = String(Date.now()), nonce = crypto.randomUUID()
  const auth = await signature(phoneKey, ['tawallaha-admin-proof-v1/' + digits, at, nonce].join('\n'))
  try {
    const response = await fetch(phoneOrigin + '/bridge/admin/activity', {
      method: 'POST', body: digits, redirect: 'manual', signal: AbortSignal.timeout(4000),
      headers: { 'x-tw-proof':'last', 'x-tw-time':at, 'x-tw-nonce':nonce, 'x-tw-auth':auth },
    })
    if (!response.ok) return unavailable()
    const { lastVerifiedAt } = await response.json() as { lastVerifiedAt?: number }
    return Response.json({ lastVerifiedAt: Number.isFinite(lastVerifiedAt) ? lastVerifiedAt : undefined }, { headers })
  } catch { return unavailable() }
}

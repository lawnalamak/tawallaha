import { ApiError, ATTENTION, type LiveReport, type LiveSection, type RequestRow, type RequestExtras, type UserRow, type PartnerRow, type Permission } from '../../../../shared/contracts/admin/index.js'
import type { AdminServerOptions } from './ports.js'

interface Binding { fetch(req: Request): Promise<Response> }
type AppRow = { user: UserRow; requests: (RequestRow & { extras?: RequestExtras })[]; queued: number }
type ChannelRow = { user?: UserRow; request?: RequestRow; incoming?: number; sent?: number; delivered?: number; failed?: number; queued?: number; otp?: string; previousVerification?: number }
type Batch<T> = { rows: T[]; asOf: number; missed?: number; partial?: boolean }
type App = Batch<AppRow> & { directory?: UserRow[] | null; reports?: LiveReport['feedback'] | null }
type Channel = Batch<ChannelRow> & {
  codes?: (NonNullable<LiveReport['codes']>[number] & { match?: string })[] | null
  network?: { count: number } | null; otp: boolean; sender: string; search: boolean; media: boolean; ai: boolean; assistant: boolean
}
type Health = { ok: boolean; email: boolean; whatsapp: boolean; providers: boolean; ai: boolean }

function feed<T>(binding: Binding, url: string, check: (v: T) => boolean) {
  // Keep plain values only. A Response or a pending fetch cannot be shared between Worker requests.
  let cache: { until: number; value: T } | undefined
  return async (): Promise<T | undefined> => {
    if (cache && cache.until > Date.now()) return cache.value
    try {
      const response = await binding.fetch(new Request(url, { signal: AbortSignal.timeout(6500) }))
      if (!response.ok) return
      const value = await response.json() as T
      if (!check(value)) return
      cache = { until: Date.now() + 4000, value }
      return value
    } catch { return }
  }
}
const batch = <T>(v: Batch<T>) => Array.isArray(v.rows) && Number.isFinite(v.asOf)
const sum = <T>(rows: T[], get: (r: T) => number | undefined) => rows.reduce((n, r) => n + (get(r) ?? 0), 0)
const day = 86400000

// The portal may send a catalogue slug or the original free text. Keep unknown values intact.
const places = new Map(Object.entries({
  jubail:'الجبيل', aljubail:'الجبيل', riyadh:'الرياض', jeddah:'جدة', dammam:'الدمام',
  makkah:'مكة', mecca:'مكة', madinah:'المدينة المنورة', medina:'المدينة المنورة', taif:'الطائف',
  khobar:'الخبر', alkhobar:'الخبر', dhahran:'الظهران', ahsa:'الأحساء', alahsa:'الأحساء',
  qatif:'القطيف', yanbu:'ينبع', abha:'أبها', tabuk:'تبوك', buraidah:'بريدة', buraydah:'بريدة',
  hail:'حائل', jazan:'جازان', najran:'نجران', arar:'عرعر', sakaka:'سكاكا', baha:'الباحة',
}))
const place = (value?:string) => typeof value === 'string' ? places.get(value.toLowerCase().replace(/[ _-]/g,'')) ?? value : undefined

export function operations(portal: Binding, personal: Binding): Pick<AdminServerOptions, 'voice' | 'partnerProof' | 'sources' | 'live' | 'sourceTimeoutMs'> {
  const internal = 'https://tawallaha.internal/admin-'
  const partners = feed<Batch<PartnerRow & { match?: string }>>(portal, internal + 'partners', batch)
  const directory = async () => {
    const source = await partners()
    return source && { ...source, rows:source.rows.map(p => ({ ...p, city:place(p.city),
      coverage:Array.isArray(p.coverage) ? p.coverage.map(c => place(c) ?? c) : undefined })) }
  }
  const app = feed<App>(personal, internal + 'activity', batch)
  const channel = feed<Channel>(portal, internal + 'channel', batch)
  const health = feed<Health>(personal, 'https://tawallaha.com/api/personal/health', v => v.ok === true)
  const partnerProof = async (id: string) => {
      if (!/^pt_[a-p]{20}$/.test(id)) return undefined
      const response = await portal.fetch(new Request(internal + 'proof', {
        headers: { 'x-tw-contact':id }, signal: AbortSignal.timeout(5000),
      }))
      if (!response.ok) return undefined
      const { lastVerifiedAt } = await response.json() as { lastVerifiedAt?: number }
      if (lastVerifiedAt === undefined) return null
      return Number.isFinite(lastVerifiedAt) && lastVerifiedAt <= Date.now() && lastVerifiedAt >= Date.now() - 7 * day
        ? lastVerifiedAt : undefined
  }
  // During the first reporting window only, recover earlier verifications from their
  // original source. Do not turn them into delivery receipts or new send attempts.
  const trackingStarted = Date.parse('2026-12-29T06:56:25.733Z')
  const cache = new Map<string, { until: number; at: number | null }>()
  const prior = async (rows: PartnerRow[], now: number) => {
    const items: NonNullable<LiveReport['priorProofs']> = []
    if (now >= trackingStarted + day || rows.length > 10) return items
    await Promise.all(rows.map(async r => {
      if (!r.phone || !/^•••• \d{4}$/.test(r.phone) || !/^pt_[a-p]{20}$/.test(r.id)) return
      const saved = cache.get(r.id)
      let at = saved?.at
      if (!saved || saved.until <= now) {
        at = await partnerProof(r.id).catch(() => undefined)
        if (at !== undefined) cache.set(r.id, { until: now + 60000, at })
      }
      if (at && at > now - day && at < trackingStarted) items.push({ at, partnerId:r.id, phone:r.phone, city:r.city })
    }))
    return items.sort((a,b) => b.at - a.at)
  }
  const peopleIn = (p?:App) => [...new Map([...(p?.directory ?? []), ...(p?.rows ?? []).map(r => r.user)].map(u => [u.id,u])).values()]
  const activity = async () => {
    const [p, w] = await Promise.all([app(), channel()])
    if (!p && !w) throw new ApiError('unavailable')
    const asOf = Math.min(p?.asOf ?? Infinity, w?.asOf ?? Infinity)
    const users = [...peopleIn(p), ...(w?.rows ?? []).flatMap(r => r.user ? [r.user] : [])]
    const requests = [...(p?.rows ?? []).flatMap(r => r.requests), ...(w?.rows ?? []).flatMap(r => r.request ? [r.request] : [])]
    return { asOf, since: asOf - day, partial: true, users, requests }
  }
  const live = async (section: LiveSection, permissions: readonly Permission[]) => {
    const can = (p: Permission) => permissions.includes(p)
    const home = section === 'home'
    const system = section === 'system'
    const comms = section === 'comms'
    const ai = section === 'ai'
    const people = home && (can('requests.view') || can('users.view'))
    const readApp = people || system || ai || section === 'support' || section === 'finance'
    const readChannel = people || system || ai || comms || (home && can('comms.view'))
    const readPortal = system || ((home || comms) && can('partners.view'))
    const [p, w, d, h] = await Promise.all([
      readApp ? app() : undefined, readChannel ? channel() : undefined,
      readPortal ? directory() : undefined, system || ai ? health() : undefined,
    ])
    const result: LiveReport = { at: Date.now(), stats: {}, sources: {
      app: readApp ? !!p && !p.missed && p.directory !== null : undefined, channel: readChannel ? !!w && !w.missed : undefined,
      portal: readPortal ? !!d && !d.partial : undefined,
    } }
    const s = result.stats
    if (home) {
      if (can('partners.view') && d) {
        s.partners = d.rows.length
        s.available = d.rows.filter(r => r.available).length
        s.pending = d.rows.filter(r => r.status === 'pending').length
      }
      if (people && (p || w)) {
        const requests = [...(p?.rows ?? []).flatMap(r => r.requests), ...(w?.rows ?? []).flatMap(r => r.request ? [r.request] : [])]
        if (can('requests.view')) {
          s.requests = requests.length
          s.urgent = requests.filter(r => ATTENTION.includes(r.status)).length
          s.offers = sum(requests, r => r.offersCount)
        }
        if (can('users.view')) {
          const appPeople = peopleIn(p)
          const contacts = (w?.rows ?? []).filter(r => !!r.user).length
          s.people = appPeople.length + contacts
          s.activePeople = appPeople.filter(u => !u.lastActiveAt || u.lastActiveAt > result.at-day).length + contacts
        }
      }
    }
    if ((home && can('comms.view')) || comms || system) {
      if (w) {
        s.sender = ['available', 'payment', 'blocked', 'limited', 'unavailable'].includes(w.sender) ? w.sender : 'unknown'
        s.otp = w.otp
        s.assistant = w.assistant
        s.incoming = sum(w.rows, r => r.incoming)
        s.delivered = sum(w.rows, r => r.delivered)
        s.sent = sum(w.rows, r => r.sent)
        s.failed = sum(w.rows, r => r.failed)
        if (Array.isArray(w.codes) && can('comms.view')) {
          const partners = new Map(d?.rows.filter(r => r.match && /^[0-9a-f]{64}$/.test(r.match)).map(r => [r.match!, r]))
          const codes = w.codes.filter(c => c.at > result.at - day && c.at <= result.at + 30000 && /^\d{4}$/.test(c.suffix)
            && ['accepted','sent','unconfirmed','failed','delivered','read'].includes(c.status)).map(c => {
            const partner = c.match ? partners.get(c.match) : undefined
            return {
              at: c.at, suffix: c.suffix, status: c.status,
              deliveredAt: Number.isFinite(c.deliveredAt) ? c.deliveredAt : undefined,
              verifiedAt: Number.isFinite(c.verifiedAt) ? c.verifiedAt : undefined,
              failedAt: Number.isFinite(c.failedAt) ? c.failedAt : undefined,
              partnerId: partner?.id, city: partner?.city,
            }
          })
          s.codeAttempts = codes.length
          s.failedCodes = codes.filter(c => c.status === 'failed').length
          s.deliveredCodes = codes.filter(c => c.status === 'delivered' || c.status === 'read').length
          s.pendingCodes = codes.length - s.deliveredCodes - s.failedCodes
          s.verifiedCodes = codes.filter(c => !!c.verifiedAt).length
          s.lastDelivery = Math.max(0,...codes.map(c => c.deliveredAt ?? 0)) || undefined
          s.lastVerification = Math.max(0,...codes.map(c => c.verifiedAt ?? 0)) || undefined
          if (comms) result.codes = codes
        }
        if ((home || comms) && can('comms.view')) {
          const known = d && can('partners.view') ? await prior(d.rows, result.at) : undefined
          if (comms) result.priorProofs = known
          if (typeof s.verifiedCodes === 'number') s.verifiedCodes += known?.length ?? 0
          s.lastVerification = Math.max(Number(s.lastVerification || 0), ...(known ?? []).map(r => r.at), ...w.rows.map(r => r.previousVerification || 0),
            ...(result.codes ?? []).map(c => c.verifiedAt || 0)) || undefined
        }
        s.network = w.network?.count
      }
    }
    if (system || ai) {
      s.appAi = h?.ai
      s.channelAi = w?.ai
      s.media = w?.media
      s.search = w?.search
      s.appQueue = p && sum(p.rows, r => r.queued)
      s.channelQueue = w && sum(w.rows, r => r.queued)
      if (system) {
        s.email = h?.email
        s.link = h?.whatsapp
        s.providers = h?.providers
      }
    }
    if (section === 'support' && p?.reports) {
      result.feedback = p.reports.filter(r => (r.kind === 'report' || r.kind === 'rating') && Number.isFinite(r.at))
        .map(r => ({ kind: r.kind, at: r.at, stars: Number.isFinite(r.stars) ? r.stars : undefined })).reverse()
    }
    if (section === 'finance' && p) {
      result.prices = p.rows.flatMap(r => r.requests.flatMap(q => q.extras?.offers ?? []))
        .filter(o => !o.withdrawn && Number.isFinite(o.price) && /^[A-Z]{3}$/.test(o.currency))
        .map(o => ({ price: o.price, currency: o.currency, at: o.at, kind: o.kind }))
        .sort((a,b) => (b.at ?? 0) - (a.at ?? 0))
    }
    return result
  }
  return {
    sourceTimeoutMs: 7500, live,
    voice: async (operator, data) => {
      const res = await portal.fetch(new Request(internal + 'voice', {
        method: 'POST', body: JSON.stringify({ ...data, operator }), signal: AbortSignal.timeout(4500),
      }))
      if (!res.ok) throw new ApiError('unavailable')
      return await res.json() as import('../../../../shared/contracts/admin/index.js').VoiceSignal
    },
    partnerProof,
    sources: {
      contact: async id => {
        const personalAccount = id.startsWith('us_')
        const endpoint = personalAccount ? 'activity' : id.startsWith('pt_') ? 'partners' : 'channel'
        const response = await (personalAccount ? personal : portal).fetch(new Request(internal + endpoint, {
          headers: { 'x-tw-contact': id }, signal: AbortSignal.timeout(7000),
        }))
        if (!response.ok) throw new ApiError(response.status === 404 ? 'not_found' : 'unavailable')
        const profile = await response.json() as { phone?: unknown; name?: unknown }
        if (typeof profile.name !== 'string' || typeof profile.phone !== 'string' ||
            (profile.phone && !/^(?:\+?[1-9]\d{6,14}|•••• \d{4})$/.test(profile.phone))) throw new ApiError('unavailable')
        return { name: profile.name.slice(0,120), phone: profile.phone }
      },
      partners: async () => {
        const data = await directory()
        if (!data) throw new ApiError('unavailable')
        return { ...data, since: 0 }
      },
      users: async () => { const { users: rows, asOf, since, partial } = await activity(); return { rows, asOf, since, partial } },
      requests: async () => { const { requests: rows, asOf, since, partial } = await activity(); return { rows, asOf, since, partial } },
      requestDetail: async id => (await app())?.rows.flatMap(r => r.requests).find(r => r.id === id)?.extras ?? {},
    },
  }
}

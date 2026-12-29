import { ApiError, ATTENTION, type LiveReport, type LiveSection, type RequestRow, type RequestExtras, type UserRow, type PartnerRow, type Permission } from '../../../../shared/contracts/admin/index.js'
import type { AdminServerOptions } from './ports.js'

interface Binding { fetch(req: Request): Promise<Response> }
type AppRow = { user: UserRow; requests: (RequestRow & { extras?: RequestExtras })[]; queued: number }
type ChannelRow = { user?: UserRow; request?: RequestRow; incoming?: number; sent?: number; delivered?: number; failed?: number; queued?: number; otp?: string }
type Batch<T> = { rows: T[]; asOf: number; missed?: number; partial?: boolean }
type App = Batch<AppRow> & { reports?: LiveReport['feedback'] | null }
type Channel = Batch<ChannelRow> & {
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

export function operations(portal: Binding, personal: Binding): Pick<AdminServerOptions, 'sources' | 'live' | 'sourceTimeoutMs'> {
  const internal = 'https://tawallaha.internal/admin-'
  const directory = feed<Batch<PartnerRow>>(portal, internal + 'partners', batch)
  const app = feed<App>(personal, internal + 'activity', batch)
  const channel = feed<Channel>(portal, internal + 'channel', batch)
  const health = feed<Health>(personal, 'https://tawallaha.com/api/personal/health', v => v.ok === true)
  const activity = async () => {
    const [p, w] = await Promise.all([app(), channel()])
    if (!p && !w) throw new ApiError('unavailable')
    const asOf = Math.min(p?.asOf ?? Infinity, w?.asOf ?? Infinity)
    const users = [...(p?.rows ?? []).map(r => r.user), ...(w?.rows ?? []).flatMap(r => r.user ? [r.user] : [])]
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
    const readPortal = system || (home && can('partners.view'))
    const [p, w, d, h] = await Promise.all([
      readApp ? app() : undefined, readChannel ? channel() : undefined,
      readPortal ? directory() : undefined, system || ai ? health() : undefined,
    ])
    const result: LiveReport = { at: Date.now(), stats: {}, sources: {
      app: readApp ? !!p && !p.missed : undefined, channel: readChannel ? !!w && !w.missed : undefined,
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
        if (can('users.view')) s.people = (p?.rows.length ?? 0) + (w?.rows ?? []).filter(r => !!r.user).length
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
        s.failedCodes = w.rows.filter(r => r.otp === 'failed').length
        s.deliveredCodes = w.rows.filter(r => r.otp === 'delivered' || r.otp === 'read').length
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
    sources: {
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

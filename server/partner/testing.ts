/** Made-up data, a stand-in for the WhatsApp record, a mailer that only remembers and a browser-like client. Tests only. */
import {
  identityKey,
  IDENTITY_HEADER,
  OFFER_SEEN_PARAM,
  PartnerError,
  type PartnerRequest,
  type Session,
} from '../../shared/contracts/partner'
import { applyCommand } from '../../src/portals/partner/domain/commands'
import { can } from '../../src/portals/partner/domain/machine'
import { seed } from '../../src/portals/partner/data/simulator/seed'
import { createPartnerApi, type PartnerApiOptions } from './api'
import { memoryStore, type PartnerData } from './memory-store'
import type { PartnerRegistry, RegistryPartner } from './registry'
import type { RequestSource } from './source'

export const ORIGIN = 'https://portal.test'
export const EMAIL_A = 'owner@demo.example'
export const EMAIL_B = 'owner-b@demo.example'
export const PHONE_A = '966500000001'
export const PHONE_B = '966500000002'

export function fakeData(now: number): PartnerData {
  const demo = seed(now)
  return {
    businesses: demo.businesses,
    emails: {
      [EMAIL_A]: { businessId: 'biz_a', employeeId: 'biz_a_e1' },
      [EMAIL_B]: { businessId: 'biz_b', employeeId: 'biz_b_e1' },
    },
    sessions: {},
    challenges: {},
    asked: {},
    sources: {},
    sends: {},
    identities: {},
    proofs: {},
    receipts: {},
    holds: {},
  }
}

/** Stands in for the WhatsApp record: it owns the requests and applies each key once. */
export function fakeRegistry(now: () => number, start = Date.now()) {
  const demo = seed(start)
  const registry = {
    records: demo.requests.map((r) => ({
      whatsapp: demo.businesses[r.businessId].business.contacts.whatsapp,
      customer: r.customer,
      view: r.view,
    })),
    /** Every call fails. */
    down: false,
    /** The write never happens and the caller is not told why. */
    failApply: false,
    /** The write happens, then the answer is lost. */
    loseReply: false,
    /** Holds `apply` until resolved. */
    wait: null as Promise<void> | null,
    applyCalls: 0,
    applied: new Set<string>(),
    async list(partner: { whatsapp: string }) {
      up()
      return structuredClone(
        registry.records.filter((r) => r.whatsapp === partner.whatsapp).map((r) => r.view),
      )
    },
    async get(partner: { whatsapp: string }, id: string) {
      up()
      const record = find(partner.whatsapp, id)
      return record ? structuredClone(record.view) : null
    },
    async apply(
      ...[partner, id, command, key]: Parameters<RequestSource['apply']>
    ): Promise<PartnerRequest> {
      up()
      registry.applyCalls++
      if (registry.failApply) throw Error('registry unreachable')
      await registry.wait
      const record = find(partner.whatsapp, id)
      if (!record) throw new PartnerError('not_found')
      const once = `${partner.whatsapp}:${key}`
      if (!registry.applied.has(once)) {
        if (!can(record.view, command.type)) throw new PartnerError('conflict', 'state')
        applyCommand(record.view, command, now())
        record.view.updatedAt = new Date(now()).toISOString()
        registry.applied.add(once)
      }
      if (registry.loseReply) throw Error('connection lost')
      return structuredClone(record.view)
    },
  }
  const up = () => {
    if (registry.down) throw Error('registry unreachable')
  }
  const find = (whatsapp: string, id: string) =>
    registry.records.find((r) => r.whatsapp === whatsapp && r.view.id === id)
  return registry satisfies RequestSource
}

/** Stands in for the original partner registry: one account per proven address, applied once per key. */
export function fakePartnerRegistry() {
  const byKey = new Map<string, RegistryPartner>()
  const registry = {
    partners: new Map<string, RegistryPartner>(),
    /** Addresses an older registry would still report as typed on an account. */
    listed: new Set<string>(),
    /** Every call fails. */
    down: false,
    /** The account is written, then the answer is lost. */
    loseReply: false,
    /** Holds `register` until resolved. */
    wait: null as Promise<void> | null,
    registerCalls: 0,
    async find(email: string) {
      up()
      return {
        partner: structuredClone(registry.partners.get(email) ?? null),
        listed: registry.listed.has(email),
      }
    },
    async register({ key, consent: _consent, ...details }: Parameters<PartnerRegistry['register']>[0]) {
      up()
      registry.registerCalls++
      await registry.wait
      let partner = byKey.get(key)
      if (!partner || partner.email !== details.email) {
        if (registry.partners.has(details.email))
          throw new PartnerError('conflict', 'already_registered')
        partner = { id: `partner_${registry.partners.size + 1}`, ...details }
        registry.partners.set(details.email, partner)
        byKey.set(key, partner)
      }
      if (registry.loseReply) throw Error('connection lost')
      return structuredClone(partner)
    },
  }
  const up = () => {
    if (registry.down) throw Error('registry unreachable')
  }
  return registry satisfies PartnerRegistry
}

export function fakeMailer() {
  const sent: { to: string; code: string }[] = []
  const mailer = {
    sent,
    failing: false,
    async sendCode({ to, code }: { to: string; code: string }) {
      if (mailer.failing) throw Error('mail provider down')
      sent.push({ to, code })
    },
  }
  return mailer
}

export function fakeServer(
  origin = ORIGIN,
  {
    withRegistry = true,
    source,
    switchboard,
    phone,
    portalOffers,
  }: {
    withRegistry?: boolean
    source?: PartnerApiOptions['source']
    switchboard?: PartnerApiOptions['switchboard']
    phone?: PartnerApiOptions['phone']
    portalOffers?: boolean
  } = {},
) {
  const clock = { ahead: 0 }
  const now = () => Date.now() + clock.ahead
  const store = memoryStore(fakeData(Date.now()))
  const mailer = fakeMailer()
  const registry = fakeRegistry(now)
  const partners = fakePartnerRegistry()
  const api = createPartnerApi({
    store,
    requests: registry,
    switchboard,
    phone,
    portalOffers,
    registry: withRegistry ? partners : undefined,
    mailer,
    now,
    origins: [origin],
    secret: 'test-only-secret',
    source,
  })
  return { api, store, registry, partners, mailer, clock, now }
}
export type FakeServer = ReturnType<typeof fakeServer>

type Call = {
  body?: unknown
  key?: string
  /** The mark of the offer on the sender's screen, when one is sent. */
  seen?: string
  /** Undefined sends the identity of the session this client last read; null sends none. */
  identity?: string | null
  origin?: string | null
}

/** What a browser does with the one Set-Cookie an answer may carry. */
export function keep(jar: { cookie: string; flow: string }, set: string) {
  const value = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
  if (set.startsWith('tw_partner_flow=')) jar.flow = value
  else jar.cookie = value
}

/**
 * One browser: it keeps the cookie and, like the portal, names who its screen was drawn for.
 * `address` is what the platform would put in CF-Connecting-IP; without it there is none.
 */
export function browser(server: FakeServer, address?: string) {
  const self = {
    /** The session cookie. */
    cookie: '',
    /** The cookie that ties mail codes, and then a proven address, to this browser. */
    flow: '',
    identity: null as string | null,
    async call(method: 'GET' | 'POST', path: string, options: Call = {}) {
      const headers = new Headers()
      if (address) headers.set('CF-Connecting-IP', address)
      const jar = [self.cookie, self.flow].filter(Boolean).join('; ')
      if (jar) headers.set('Cookie', jar)
      const origin = options.origin === undefined ? ORIGIN : options.origin
      if (method === 'POST' && origin) headers.set('Origin', origin)
      if (method === 'POST') headers.set('Content-Type', 'application/json')
      const identity = options.identity === undefined ? self.identity : options.identity
      if (identity) headers.set(IDENTITY_HEADER, identity)
      if (options.key) headers.set('Idempotency-Key', options.key)
      const mark =
        options.seen === undefined ? '' : `?${new URLSearchParams({ [OFFER_SEEN_PARAM]: options.seen })}`
      const response = await server.api.handle(
        new Request(`${ORIGIN}/partner/v1${path}${mark}`, {
          method,
          headers,
          body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
        }),
      )
      const set = response.headers.get('Set-Cookie')
      if (set) keep(self, set)
      const text = await response.text()
      return { status: response.status, body: text ? JSON.parse(text) : undefined, setCookie: set }
    },
    get: (path: string, options?: Call) => self.call('GET', path, options),
    post: (path: string, body?: unknown, options?: Call) =>
      self.call('POST', path, { ...options, body }),
    /** Reads the session, as the portal does after signing in. */
    async whoAmI() {
      const session = (await self.get('/session', { identity: null })).body as Session | null
      self.identity = identityKey(session)
      return session
    },
    async signIn(email: string) {
      const started = await self.post('/auth/email/start', { email })
      const code = server.mailer.sent.filter((m) => m.to === email).at(-1)!.code
      const result = await self.post('/auth/email/verify', {
        challengeId: started.body.challengeId,
        code,
      })
      await self.whoAmI()
      return result
    },
  }
  return self
}

type Dispatch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}>

/**
 * A whole phone sign-in as a host would run it: the browser starts, then the host hands the door a
 * proof with that browser's cookie. The proof itself is invented: nothing here proves a number.
 */
export async function phoneHandoff(
  send: Dispatch,
  body: { phone: string; account?: object },
  headers: Record<string, string> = {},
) {
  const started = await send(`${ORIGIN}/partner/v1/phone/start`, {
    method: 'POST',
    headers: { ...headers, Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: body.phone }),
  })
  const flow = started.headers.get('Set-Cookie')!.split(';')[0]
  // The stand-in's link ends with the state it was given.
  const state = ((await started.json()) as { link: string }).link.slice(-64)
  const proof = {
    id: crypto.randomUUID() + crypto.randomUUID(),
    state,
    expiresAt: Date.now() + 300_000,
  }
  return send('https://portal.internal/verified-phone', {
    method: 'POST',
    headers: { ...headers, Cookie: flow },
    body: JSON.stringify({ ...body, proof }),
  })
}

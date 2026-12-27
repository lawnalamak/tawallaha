/** Made-up data, a stand-in for the WhatsApp record, a mailer that only remembers and a browser-like client. Tests only. */
import {
  identityKey,
  IDENTITY_HEADER,
  PartnerError,
  type PartnerRequest,
  type Session,
} from '../../shared/contracts/partner'
import { applyCommand } from '../../src/portals/partner/domain/commands'
import { can } from '../../src/portals/partner/domain/machine'
import { seed } from '../../src/portals/partner/data/simulator/seed'
import { createPartnerApi } from './api'
import { memoryStore, type PartnerData } from './memory-store'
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
    sends: {},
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

export function fakeServer(origin = ORIGIN) {
  const clock = { ahead: 0 }
  const now = () => Date.now() + clock.ahead
  const store = memoryStore(fakeData(Date.now()))
  const mailer = fakeMailer()
  const registry = fakeRegistry(now)
  const api = createPartnerApi({
    store,
    requests: registry,
    mailer,
    now,
    origins: [origin],
    secret: 'test-only-secret',
  })
  return { api, store, registry, mailer, clock, now }
}
export type FakeServer = ReturnType<typeof fakeServer>

type Call = {
  body?: unknown
  key?: string
  /** Undefined sends the identity of the session this client last read; null sends none. */
  identity?: string | null
  origin?: string | null
}

/** One browser: it keeps the cookie and, like the portal, names who its screen was drawn for. */
export function browser(server: FakeServer) {
  const self = {
    cookie: '',
    identity: null as string | null,
    async call(method: 'GET' | 'POST', path: string, options: Call = {}) {
      const headers = new Headers()
      if (self.cookie) headers.set('Cookie', self.cookie)
      const origin = options.origin === undefined ? ORIGIN : options.origin
      if (method === 'POST' && origin) headers.set('Origin', origin)
      if (method === 'POST') headers.set('Content-Type', 'application/json')
      const identity = options.identity === undefined ? self.identity : options.identity
      if (identity) headers.set(IDENTITY_HEADER, identity)
      if (options.key) headers.set('Idempotency-Key', options.key)
      const response = await server.api.handle(
        new Request(`${ORIGIN}/partner/v1${path}`, {
          method,
          headers,
          body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
        }),
      )
      const set = response.headers.get('Set-Cookie')
      if (set) self.cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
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

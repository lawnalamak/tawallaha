/** Made-up data, a mailer that only remembers, and a browser-like client. Tests only. */
import { identityKey, IDENTITY_HEADER, type Session } from '../../shared/contracts/partner'
import { seed } from '../../src/portals/partner/data/simulator/seed'
import { createPartnerApi } from './api'
import { memoryStore, type PartnerData } from './memory-store'

export const ORIGIN = 'https://portal.test'
export const EMAIL_A = 'owner@demo.example'
export const EMAIL_B = 'owner-b@demo.example'
export const PHONE_A = '966500000001'
export const PHONE_B = '966500000002'

export function fakeData(now: number): PartnerData {
  const demo = seed(now)
  return {
    businesses: demo.businesses,
    requests: demo.requests,
    emails: {
      [EMAIL_A]: { businessId: 'biz_a', employeeId: 'biz_a_e1' },
      [EMAIL_B]: { businessId: 'biz_b', employeeId: 'biz_b_e1' },
    },
    sessions: {},
    challenges: {},
    sends: {},
    receipts: {},
  }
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
  const api = createPartnerApi({ store, mailer, now, origins: [origin], secret: 'test-only-secret' })
  return { api, store, mailer, clock, now }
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

import { operations } from './operations.js'
import { Buffer } from 'node:buffer'
import { audit } from './access.js'
import { bindingSources, type ReadBinding } from './binding.js'
import { createDurableStore } from './durable-store.js'
import { createAdminHandler } from './handler.js'
import { failure } from './http.js'
import { createInvited } from './invites.js'
import { createNodeVerifier } from './verifier.js'

const origin = 'https://tawallaha.com'
type Storage = Parameters<typeof createDurableStore>[0] & {
  getAlarm(): Promise<number | null>
  setAlarm(time: number): Promise<void>
}
interface State {
  storage: Storage
  blockConcurrencyWhile<T>(action: () => Promise<T>): Promise<T>
}
interface Fetcher {
  fetch(request: Request): Promise<Response>
}
interface Env {
  PORTAL?: Fetcher
  PERSONAL?: Fetcher
  ASSETS: Fetcher
  ADMIN_IDENTITY: { idFromName(key: string): unknown; get(id: unknown): Fetcher }
  ADMIN_SEAL_KEY?: string
  ADMIN_OWNER_SETUP?: string
  /** Optional, private and read only: docs/portals/admin/READ_BINDING.md. Without it sign-in works all the same. */
  ADMIN_SOURCE?: ReadBinding
  /** What the Worker behind ADMIN_SOURCE answers, comma separated. Anything not named is `not_connected`. */
  ADMIN_SOURCE_SERVES?: string
}

// Provision only from private deployment settings. The URL fragment is held
// by the operator; neither the server nor the public bundle has the raw link.
async function initialize(storage: Storage, setup?: string) {
  if (!setup) return
  await createDurableStore(storage).transaction(async (tx) => {
    if ((await tx.entries('staff')).length) return
    const { email, digest, expiresAt } = JSON.parse(setup)
    const now = Date.now()
    if (
      typeof email !== 'string' ||
      typeof digest !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(digest) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt > now + 72 * 3600000
    )
      throw Error('Invalid provisioning')
    if (expiresAt <= now) return
    const owner = await createInvited(tx, 'مالك تولاها', email.trim().toLowerCase(), 'owner')
    await tx.put('invites', digest, { staffId: owner.id, expiresAt })
    await audit(tx, now, owner, 'staff.add', owner.id, 'initial owner activation pending', 'ok')
  })
}

export class AdminIdentity {
  private handle?: Fetcher['fetch']
  constructor(
    private state: State,
    env: Env,
  ) {
    if (!env.ADMIN_SEAL_KEY || !/^[a-f0-9]{64}$/.test(env.ADMIN_SEAL_KEY)) return
    const storage = state.storage
    this.handle = createAdminHandler({
      store: createDurableStore(storage),
      origin,
      appUrl: origin + '/admin/',
      basis: 'actual',
      clientIp: (req) => req.headers.get('cf-connecting-ip') || 'unknown',
      verifier: createNodeVerifier({ sealingKey: Buffer.from(env.ADMIN_SEAL_KEY, 'hex') }),
      ...(env.PORTAL && env.PERSONAL
        ? operations(env.PORTAL, env.PERSONAL)
        : { sources: bindingSources(env.ADMIN_SOURCE, env.ADMIN_SOURCE_SERVES) }),
    })
    state.blockConcurrencyWhile(async () => {
      await initialize(storage, env.ADMIN_OWNER_SETUP)
      if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now() + 3600000)
    })
  }
  async fetch(request: Request) {
    if (!this.handle) return failure('unavailable')
    return this.handle(request)
  }
  async alarm() {
    const storage = this.state.storage
    const now = Date.now()
    await storage.setAlarm(now + 3600000)
    await createDurableStore(storage).transaction(async (tx) => {
      for (const [id,row] of await tx.entries('callbacks')) {
        if ((row.stage === 'done' || row.stage === 'cancelled') && row.updated < now - 30 * 86400000)
          await tx.delete('callbacks',id)
      }
      for (const table of ['sessions', 'invites', 'challenges', 'enrollments', 'attempts'] as const) {
        for (const [id, row] of await tx.entries(table))
          if (row.expiresAt <= now) await tx.delete(table, id)
      }
    })
  }
}

const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    if (url.origin !== origin) return failure('not_found')
    if (path.startsWith('/api/admin/')) {
      try {
        const ns = env.ADMIN_IDENTITY
        return await ns.get(ns.idFromName('tawallaha-admin-v1')).fetch(request)
      } catch {
        return failure('unavailable')
      }
    }
    if (!['GET', 'HEAD'].includes(request.method)) return failure('not_found')
    if (path === '/admin') return Response.redirect(origin + '/admin/', 308)
    if (path !== '/admin/' && !/^\/admin\/assets\/[\w.-]+\.(js|css|woff2|webp|svg)$/.test(path))
      return failure('not_found')
    const res = await env.ASSETS.fetch(new Request(origin + path, { method: request.method }))
    const headers = new Headers(res.headers)
    headers.set('content-security-policy', policy)
    headers.set('x-robots-tag', 'noindex, nofollow, noarchive')
    headers.set('referrer-policy', 'no-referrer')
    headers.set('x-content-type-options', 'nosniff')
    headers.set('cache-control', 'no-store')
    return new Response(res.body, { status: res.status, headers })
  },
}

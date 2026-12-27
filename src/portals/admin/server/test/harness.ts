/** Test-only wiring: a memory store, fake people under example.test and a controllable clock. */
import assert from 'node:assert/strict'
import type { Role, Session } from '../../../../../shared/contracts/admin/index.js'
import { totp } from '../../src/api/totp.js'
import { createAdminHandler } from '../handler.js'
import { createMemoryStore } from '../memory-store.js'
import type { AdminServerOptions, StaffRecord } from '../ports.js'
import { createNodeVerifier } from '../verifier.js'

export const ORIGIN = 'https://admin.example.test'
export const PASSWORD = 'fixture horse battery'
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

export interface Reply { status: number; body: any; headers: Headers }
export type Client = ReturnType<typeof client>

function client(handle: (request: Request) => Promise<Response>, ip: string) {
  let cookie = ''
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string | undefined> = {}): Promise<Reply> => {
    const all: Record<string, string | undefined> = {
      'x-admin-request': '1', 'x-test-ip': ip,
      ...(method === 'GET' ? {} : { origin: ORIGIN, 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
      ...headers,
    }
    const response = await handle(new Request(`${ORIGIN}/api/admin${path}`, {
      method,
      headers: Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined),
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body ?? {}),
    }))
    const set = response.headers.get('set-cookie')
    if (set) cookie = /Max-Age=0/i.test(set) ? '' : set.split(';')[0]!
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : undefined, headers: response.headers }
  }
  return {
    get: (path: string, headers?: Record<string, string | undefined>) => send('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string | undefined>) => send('POST', path, body, headers),
    get cookie() { return cookie },
    set cookie(value: string) { cookie = value },
  }
}

export async function harness(overrides: Partial<AdminServerOptions> = {}) {
  const store = createMemoryStore()
  const clock = { now: Date.UTC(2026, 0, 1, 9) }
  const verifier = createNodeVerifier({ sealingKey: Buffer.alloc(32, 7), scryptCost: 2 ** 10 })
  const outbox: { email: string; name: string; link: string; expiresAt: number }[] = []
  const errors: unknown[] = []
  const secrets = new Map<string, string>()
  const options: AdminServerOptions = {
    store, verifier, origin: ORIGIN, basis: 'demo',
    invites: { send: async (message) => void outbox.push(message) },
    clientIp: (request) => request.headers.get('x-test-ip') ?? '',
    now: () => clock.now,
    onError: (error) => errors.push(error),
    ...overrides,
  }
  const handle = createAdminHandler(options)

  const emailOf = (id: string) => `${id}@example.test`
  async function addStaff(id: string, role: Role, extra: Partial<StaffRecord> = {}) {
    const secret = verifier.newTotpSecret()
    secrets.set(id, secret)
    const record: StaffRecord = {
      id, name: `Fixture ${id}`, email: emailOf(id), role, active: true, invited: false, lastLoginAt: 0, version: 1,
      passwordHash: await verifier.hashPassword(PASSWORD), totpSealed: await verifier.seal(secret), ...extra,
    }
    await store.transaction((tx) => tx.put('staff', id, record))
    return record
  }
  const code = (id: string, at = clock.now) => totp(secrets.get(id)!, at)
  const newClient = (ip = '192.0.2.1') => client(handle, ip)

  /** Signs in through the API, one period later so the code has never been used. */
  async function signIn(id: string, using = newClient()) {
    clock.now += 30_000
    const login = await using.post('/auth/login', { email: emailOf(id), password: PASSWORD })
    assert.equal(login.status, 200)
    const verified = await using.post('/auth/verify', { challengeId: login.body.challengeId, code: await code(id) })
    assert.equal(verified.status, 200)
    return Object.assign(using, { session: verified.body as Session })
  }

  /** Every stored record, to check what is and is not written down. */
  const dump = () => store.transaction(async (tx) => JSON.stringify(await Promise.all(
    (['staff', 'sessions', 'challenges', 'invites', 'enrollments', 'attempts', 'logins', 'audit', 'receipts', 'roles'] as const)
      .map(async (table) => [table, await tx.entries(table)]))))

  return { store, clock, verifier, outbox, errors, secrets, handle, addStaff, emailOf, code, client: newClient, signIn, dump }
}

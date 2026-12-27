import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PartnerError, type PartnerGateway, type Session } from '../../../../shared/contracts/partner'
import { guard, identity, sessionReader } from '../app/sessionGuard'

const session = (businessId: string, role: Session['role'] = 'owner'): Session => ({
  businessId,
  employeeId: `${businessId}_emp`,
  role,
  expiresAt: '2030-01-01T00:00:00.000Z',
})
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

/** A gateway whose answers the test controls; `calls` records what reached it. */
function fake(current: { session: Session | null }) {
  const calls: string[] = []
  const gateway = {
    mode: 'live',
    workspace: async () => (calls.push('workspace'), { business: current.session?.businessId }),
    act: async () => void calls.push('act'),
  } as unknown as PartnerGateway
  return { gateway, calls }
}
const guarded = (current: { session: Session | null }, refused: () => void = () => {}) => {
  const { gateway, calls } = fake(current)
  const bound = guard(gateway, identity(current.session)!, async () => current.session, refused)
  return { bound, gateway, calls }
}
const changed = (error: unknown) => error instanceof PartnerError && error.message === 'account_changed'
const ended = (error: unknown) => error instanceof PartnerError && error.message === 'unauthorized'

test('identity covers the business, the employee and the role', () => {
  assert.equal(identity(null), null)
  assert.notEqual(identity(session('a')), identity(session('b')))
  assert.notEqual(identity(session('a', 'owner')), identity(session('a', 'viewer')))
  assert.equal(identity(session('a')), identity({ ...session('a'), expiresAt: 'later' }))
})

test('a slow session answer never replaces a newer one', async () => {
  const old = deferred<Session | null>()
  const answers = [old.promise, Promise.resolve(session('b'))]
  const applied: (string | null)[] = []
  const read = sessionReader(
    () => answers.shift()!,
    (s) => applied.push(s?.businessId ?? null),
  )
  const first = read()
  await new Promise((done) => setImmediate(done))
  await read()
  old.resolve(session('a'))
  assert.equal((await first)?.businessId, 'b', 'the late caller learns the newer answer too')
  assert.deepEqual(applied, ['b'])
})

test('callers in the same turn share one session read', async () => {
  let reads = 0
  const read = sessionReader(
    async () => (reads++, session('a')),
    () => {},
  )
  await Promise.all([read(), read(), read()])
  assert.equal(reads, 1)
  await read()
  assert.equal(reads, 2)
})

test('data is handed over only while the session is still the same', async () => {
  const current = { session: session('a') as Session | null }
  const { bound } = guarded(current)
  assert.deepEqual(await bound.workspace(), { business: 'a' })
  current.session = session('b')
  await assert.rejects(bound.workspace(), changed)
  current.session = session('a', 'viewer')
  await assert.rejects(bound.workspace(), changed)
  current.session = null
  await assert.rejects(bound.workspace(), ended)
})

test('a write is not sent once the account has changed or ended', async () => {
  const current = { session: session('a') as Session | null }
  const { bound, calls } = guarded(current)
  current.session = session('b')
  await assert.rejects(bound.act({ type: 'accept_opportunities' }, 'key'), changed)
  current.session = null
  await assert.rejects(bound.act({ type: 'accept_opportunities' }, 'key'), ended)
  assert.deepEqual(calls, [])
})

test('a 401 on data is reported at once, even if the session still answers', async () => {
  const current = { session: session('a') as Session | null }
  let refused = 0
  const { bound, gateway } = guarded(current, () => refused++)
  gateway.workspace = async () => {
    throw new PartnerError('unauthorized')
  }
  await assert.rejects(bound.workspace(), ended)
  assert.equal(refused, 1)
})

test('another error for an account that is gone is reported as the change, not as its own', async () => {
  const current = { session: session('a') as Session | null }
  const { bound, gateway } = guarded(current)
  gateway.workspace = async () => {
    throw new PartnerError('not_found')
  }
  await assert.rejects(bound.workspace(), (e) => e instanceof PartnerError && e.code === 'not_found')
  current.session = session('b')
  await assert.rejects(bound.workspace(), changed)
})

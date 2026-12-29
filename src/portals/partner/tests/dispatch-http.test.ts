import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PartnerError, type ErrorCode } from '../../../../shared/contracts/partner'
import type { DispatchSnapshot } from '../../../../shared/contracts/partner/dispatch'
import { httpDispatch } from '../data/dispatch'

const snapshot: DispatchSnapshot = {
  version: 1,
  businessId: 'biz',
  employeeId: 'emp',
  role: 'owner',
  capabilities: ['claim', 'assign'],
  available: true,
  roster: [{ id: 'emp', name: 'مالك تجريبي', role: 'owner', branchIds: [], available: true }],
  items: [],
  serverTime: '2027-01-10T09:00:00.000Z',
}

type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown }

/** A server that gives the queued answers in order and remembers what it was asked. */
function server(...answers: (Response | Error)[]) {
  const seen: Seen[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      method: init.method!,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    })
    assert.equal(init.credentials, 'include')
    const answer = answers.shift()!
    if (answer instanceof Error) throw answer
    return answer
  }) as unknown as typeof fetch
  return { seen, fetcher }
}
const json = (value: unknown, status = 200) => Response.json(value, { status })
const fails = (run: Promise<unknown>, code: ErrorCode) =>
  assert.rejects(run, (e: unknown) => e instanceof PartnerError && e.code === code)

test('reads the snapshot and names the identity the screen was drawn for', async () => {
  const { seen, fetcher } = server(json(snapshot))
  const dispatch = httpDispatch('https://x.test', fetcher).boundTo('biz:emp:owner')
  assert.deepEqual(await dispatch.snapshot(), snapshot)
  assert.equal(seen[0].url, 'https://x.test/partner/v1/dispatch')
  assert.equal(seen[0].method, 'GET')
  assert.equal(seen[0].headers['X-Partner-Identity'], 'biz:emp:owner')
})

test('a server without the route offers no dispatch, and that is not an error', async () => {
  for (const answer of [json({ error: 'no_route' }, 404), new Response('<html>', { status: 404 })]) {
    const { fetcher } = server(answer)
    assert.equal(await httpDispatch('', fetcher).snapshot(), null)
  }
})

test('an ended session, a lost connection and a foreign body are told apart', async () => {
  const run = (answer: Response | Error) => httpDispatch('', server(answer).fetcher).snapshot()
  await fails(run(json({ error: 'unauthorized' }, 401)), 'unauthorized')
  await fails(run(new TypeError('failed')), 'network')
  await fails(run(json({ ...snapshot, customerPhone: '1' })), 'invalid')
  await fails(run(new Response('<html>', { status: 200 })), 'invalid')
})

test('an action carries its key and answers with the new snapshot', async () => {
  const { seen, fetcher } = server(json(snapshot))
  const dispatch = httpDispatch('', fetcher)
  let changes = 0
  dispatch.subscribe(() => changes++)()
  const stop = dispatch.subscribe(() => changes++)
  await dispatch.act({ type: 'claim', requestId: 'r1', expectedRevision: 3 }, 'key-1')
  stop()
  assert.equal(seen[0].url, '/partner/v1/dispatch/actions')
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].headers['Idempotency-Key'], 'key-1')
  assert.deepEqual(seen[0].body, { type: 'claim', requestId: 'r1', expectedRevision: 3 })
  assert.equal(changes, 1)
})

for (const [status, detail, code] of [
  [409, 'claim_lost', 'conflict'],
  [409, 'stale', 'conflict'],
  [404, 'not_found', 'not_found'],
] as const)
  test(`a ${detail} response refreshes screens immediately without replaying the claim`, async () => {
    const { seen, fetcher } = server(json({ error: detail }, status))
    const dispatch = httpDispatch('', fetcher)
    let changes = 0
    const stop = dispatch.subscribe(() => changes++)
    await fails(dispatch.act({ type: 'claim', requestId: 'r1', expectedRevision: 3 }, 'k'), code)
    stop()
    assert.equal(seen.length, 1)
    assert.equal(changes, 1)
  })

test('invitations are listed after a number is proven, and answered without a role or business', async () => {
  const invite = {
    inviteId: 'inv1',
    businessName: 'منشأة تجريبية',
    role: 'technician' as const,
    expiresAt: '2027-02-01T00:00:00.000Z',
  }
  const { seen, fetcher } = server(json([invite]), new Response(null, { status: 204 }))
  const dispatch = httpDispatch('', fetcher)
  assert.deepEqual(await dispatch.invites(), [invite])
  await dispatch.answerInvite('inv1', true, 'key-2')
  assert.equal(seen[0].url, '/partner/v1/team/join')
  assert.deepEqual(seen[1].body, { inviteId: 'inv1', accept: true })
})

test('a server without invitations says so with null', async () => {
  const { fetcher } = server(json({ error: 'no_route' }, 404))
  assert.equal(await httpDispatch('', fetcher).invites(), null)
})

test('a device is registered and removed through the devices route', async () => {
  const receipt = { deviceId: 'd1', enabled: true }
  const { seen, fetcher } = server(json(receipt), json({ deviceId: 'd1', enabled: false }))
  const dispatch = httpDispatch('', fetcher)
  assert.deepEqual(await dispatch.registerDevice('android', 'token-value', 'k1'), receipt)
  await dispatch.removeDevice('d1', 'k2')
  assert.deepEqual(seen[0].body, { type: 'subscribe', platform: 'android', token: 'token-value' })
  assert.deepEqual(seen[1].body, { type: 'unsubscribe', deviceId: 'd1' })
})

test('a server without task distribution is left alone for a while, then asked again', async () => {
  const missing = () => json({ error: { code: 'no_route' } }, 404)
  const { seen, fetcher } = server(missing(), json(snapshot))
  let time = 0
  const dispatch = httpDispatch('', fetcher, 15_000, () => time)
  assert.equal(await dispatch.snapshot(), null)
  time = 4 * 60_000
  assert.equal(await dispatch.boundTo('biz:emp:owner').snapshot(), null)
  assert.equal(seen.length, 1)
  time = 5 * 60_000
  assert.deepEqual(await dispatch.snapshot(), snapshot)
  assert.equal(seen.length, 2)
})

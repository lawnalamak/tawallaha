import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PartnerError, type Session } from '../../../../shared/contracts/partner'
import type { DispatchSnapshot } from '../../../../shared/contracts/partner/dispatch'
import { guardDispatch } from '../app/sessionGuard'
import type { DispatchGateway } from '../data/dispatch'

const session: Session = {
  businessId: 'biz',
  employeeId: 'emp',
  role: 'agent',
  expiresAt: '2030-01-01T00:00:00.000Z',
}
const snapshot = (over: Partial<DispatchSnapshot> = {}): DispatchSnapshot => ({
  version: 1,
  businessId: 'biz',
  employeeId: 'emp',
  role: 'agent',
  capabilities: [],
  available: true,
  roster: [],
  items: [],
  serverTime: '2027-01-10T09:00:00.000Z',
  ...over,
})

function fake(answer: () => DispatchSnapshot | null) {
  const calls: string[] = []
  const gateway = {
    boundTo(identity: string) {
      calls.push('bound ' + identity)
      return gateway
    },
    snapshot: async () => answer(),
    act: async () => (calls.push('act'), answer()!),
  } as unknown as DispatchGateway
  return { gateway, calls }
}
const changed = (e: unknown) => e instanceof PartnerError && e.message === 'account_changed'

test('requests name the identity of the screen', async () => {
  const { gateway, calls } = fake(() => null)
  const bound = guardDispatch(gateway, 'biz:emp:agent', async () => session, () => {})
  assert.equal(await bound.snapshot(), null)
  assert.deepEqual(calls, ['bound biz:emp:agent'])
})

test('a snapshot drawn for someone else is never handed over', async () => {
  let reads = 0
  for (const other of [{ businessId: 'x' }, { employeeId: 'x' }, { role: 'owner' as const }]) {
    const bound = guardDispatch(
      fake(() => snapshot(other)).gateway,
      'biz:emp:agent',
      async () => (reads++, session),
      () => {},
    )
    await assert.rejects(bound.snapshot(), changed)
    await assert.rejects(bound.act({ type: 'availability', available: false }, 'k'), changed)
  }
  assert.ok(reads > 0)
})

test('nothing is sent once the account of the screen is gone', async () => {
  const { gateway, calls } = fake(() => snapshot())
  const bound = guardDispatch(gateway, 'biz:emp:agent', async () => null, () => {})
  await assert.rejects(bound.act({ type: 'availability', available: false }, 'k'))
  assert.ok(!calls.includes('act'))
})

test('a refusal from the server closes the screen', async () => {
  let refused = 0
  const bound = guardDispatch(
    fake(() => {
      throw new PartnerError('unauthorized')
    }).gateway,
    'biz:emp:agent',
    async () => session,
    () => refused++,
  )
  await assert.rejects(bound.snapshot())
  assert.equal(refused, 1)
})

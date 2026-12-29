import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Capability, WorkItem } from '../../../../shared/contracts/partner/dispatch'
import { byUrgency, taskActions } from '../domain/tasks'

const all: Capability[] = ['claim', 'assign', 'travel', 'availability']
const item = (patch: Partial<WorkItem> = {}): WorkItem => ({
  requestId: 'r1',
  state: 'scheduled',
  revision: 0,
  branchId: null,
  employeeId: null,
  progress: 'unassigned',
  updatedAt: '2027-01-10T09:00:00.000Z',
  ...patch,
})
const acts = (
  who: { id: string; role: Parameters<typeof taskActions>[1]['role'] },
  patch: Partial<WorkItem> = {},
  capabilities = all,
) => taskActions(item(patch), who, capabilities).sort()

const owner = { id: 'o', role: 'owner' } as const
const agent = { id: 'a', role: 'agent' } as const
const tech = { id: 't', role: 'technician' } as const
const viewer = { id: 'v', role: 'viewer' } as const
const held = { employeeId: 't', progress: 'assigned' } as const

test('a free task may be claimed by those who answer customers, and assigned by managers', () => {
  assert.deepEqual(acts(owner), ['assign', 'claim'])
  assert.deepEqual(acts(agent), ['claim'])
  assert.deepEqual(acts(tech), [])
  assert.deepEqual(acts(viewer), [])
})

test('only the holder reports the trip, and the holder or a manager gives the task back', () => {
  assert.deepEqual(acts(tech, held), ['en_route', 'release'])
  assert.deepEqual(acts(tech, { ...held, progress: 'en_route' }), ['arrived', 'release'])
  assert.deepEqual(acts(owner, held), ['assign', 'release'])
  assert.deepEqual(acts(agent, held), [])
})

test('there is no trip before the appointment, and nothing changes once work has started', () => {
  assert.deepEqual(acts(tech, { ...held, state: 'offered' }), ['release'])
  for (const progress of ['working', 'reported', 'closed'] as const)
    assert.deepEqual(acts(owner, { ...held, progress }), [], progress)
})

test('an action the server does not offer is never listed', () => {
  assert.deepEqual(acts(owner, {}, []), [])
  assert.deepEqual(acts(tech, held, ['travel']), ['en_route'])
})

test('work under way comes first, then what waits longest', () => {
  const list = [
    item({ requestId: 'free' }),
    item({ requestId: 'new', progress: 'assigned', updatedAt: '2027-01-10T08:00:00.000Z' }),
    item({ requestId: 'old', progress: 'assigned', updatedAt: '2027-01-09T08:00:00.000Z' }),
    item({ requestId: 'road', progress: 'en_route' }),
    item({ requestId: 'site', progress: 'working' }),
  ]
  assert.deepEqual(
    byUrgency(list).map((i) => i.requestId),
    ['site', 'road', 'old', 'new', 'free'],
  )
})

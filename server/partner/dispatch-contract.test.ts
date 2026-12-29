import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceAction, dispatchAction, dispatchSnapshot, joinAction, teamInvite } from '../../shared/contracts/partner/dispatch'

test('dispatch commands name a version, never a tenant or actor', () => {
  const claim = { type: 'claim', requestId: 'req', expectedRevision: 0 }
  assert.equal(dispatchAction.safeParse(claim).success, true)
  assert.equal(dispatchAction.safeParse({ ...claim, businessId: 'other' }).success, false)
  assert.equal(dispatchAction.safeParse({ ...claim, employeeId: 'other' }).success, false)
  assert.equal(dispatchAction.safeParse({ ...claim, expectedRevision: undefined }).success, false)
  assert.equal(dispatchAction.safeParse({ ...claim, type: 'assign', employeeId: 'a', branchId: null }).success, true)
  assert.equal(dispatchAction.safeParse({ ...claim, expectedRevision: -1 }).success, false)
  assert.equal(dispatchAction.safeParse({ ...claim, type: 'completed' }).success, false)
})
test('staff invitations cannot grant ownership and devices cannot pick a user', () => {
  const invite = { inviteId: 'inv', businessName: 'Test', role: 'agent', expiresAt: new Date().toISOString() }
  assert.equal(teamInvite.safeParse(invite).success, true)
  assert.equal(teamInvite.safeParse({ ...invite, role: 'owner' }).success, false)
  assert.equal(joinAction.safeParse({ inviteId: 'inv', accept: true, role: 'owner' }).success, false)
  assert.equal(deviceAction.safeParse({ type: 'subscribe', platform: 'ios', token: 'test', employeeId: 'other' }).success, false)
})
test('a snapshot supports an empty shift and rejects phone numbers on its roster', () => {
  const snapshot = {
    version: 1, capabilities: ['availability'], businessId: 'biz', employeeId: 'first',
    role: 'agent', available: false, roster: [], items: [], serverTime: new Date().toISOString(),
  }
  assert.equal(dispatchSnapshot.safeParse(snapshot).success, true)
  const staff = { id: 'first', name: 'Test', role: 'agent', available: true, branchIds: [] }
  assert.equal(dispatchSnapshot.safeParse({ ...snapshot, roster: [staff] }).success, true)
  assert.equal(dispatchSnapshot.safeParse({ ...snapshot, roster: [{ ...staff, phone: 'private' }] }).success, false)
})

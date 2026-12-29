import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canRunAction, canRunCommand } from '../domain/capabilities'

const none = { capabilities: [], preview: false }
const only = (...capabilities: Parameters<typeof canRunAction>[1]['capabilities']) => ({
  capabilities,
  preview: false,
})

test('with no task distribution, only what the live server does today is offered', () => {
  for (const type of ['view', 'send_offer', 'revise_offer', 'withdraw_offer', 'decline'] as const)
    assert.equal(canRunCommand(type, none), true, type)
  for (const type of ['confirm_appointment', 'start', 'report_done', 'add_proof', 'ask_clarification'] as const)
    assert.equal(canRunCommand(type, none), false, type)
  assert.equal(canRunAction('set_receiving', none), true)
  assert.equal(canRunAction('accept_opportunities', none), true)
  for (const type of ['save_employee', 'save_branch', 'save_service', 'update_business', 'read_notifications'] as const)
    assert.equal(canRunAction(type, none), false, type)
})

test('each capability opens its own actions and no others', () => {
  assert.equal(canRunAction('save_employee', only('team')), true)
  assert.equal(canRunAction('save_time_off', only('availability', 'profile')), false)
  assert.equal(canRunAction('remove_time_off', only('availability', 'profile')), false)
  assert.equal(canRunAction('save_branch', only('team')), false)
  assert.equal(canRunAction('remove_branch', only('branches')), true)
  assert.equal(canRunCommand('report_done', only('execution')), true)
  assert.equal(canRunCommand('ask_clarification', only('execution')), false)
})

test('what the contract has no capability for stays in the preview', () => {
  for (const type of ['open_ticket', 'request_data_deletion'] as const) {
    assert.equal(canRunAction(type, only('team', 'profile', 'reports')), false)
    assert.equal(canRunAction(type, { capabilities: [], preview: true }), true)
  }
})

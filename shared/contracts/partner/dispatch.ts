/**
 * Shared partner app contract, v1. Additive to /partner/v1.
 * The presence of these types does not mean an endpoint is deployed.
 * The dispatch snapshot is already filtered to the signed-in employee.
 */
import { z } from 'zod'
import { id, isoTime, text } from './common'
import { role, employee } from './org'
import { requestState } from './request'

export const dispatchPaths = {
  snapshot: '/partner/v1/dispatch',
  action: '/partner/v1/dispatch/actions',
  join: '/partner/v1/team/join',
  devices: '/partner/v1/devices',
} as const

export const capability = z.enum([
  'team', 'branches', 'availability', 'assign', 'claim', 'travel',
  'execution', 'notifications', 'push', 'location', 'attachments',
  'catalog', 'profile', 'reports', 'assistant',
])
export type Capability = z.infer<typeof capability>

const revision = z.number().int().nonnegative()
const workItem = z.strictObject({
  requestId: id,
  state: requestState,
  revision,
  branchId: id.nullable(),
  employeeId: id.nullable(),
  progress: z.enum(['unassigned', 'assigned', 'en_route', 'arrived', 'working', 'reported', 'closed']),
  updatedAt: isoTime,
})
export type WorkItem = z.infer<typeof workItem>

export const dispatchSnapshot = z.strictObject({
  version: z.literal(1),
  businessId: id,
  employeeId: id,
  role,
  capabilities: z.array(capability),
  available: z.boolean(),
  roster: z.array(employee.pick({ id: true, name: true, role: true, branchIds: true }).extend({
    available: z.boolean(),
  })),
  items: z.array(workItem),
  serverTime: isoTime,
})
export type DispatchSnapshot = z.infer<typeof dispatchSnapshot>

const target = { requestId: id, expectedRevision: revision }
export const dispatchAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('availability'), available: z.boolean() }),
  z.strictObject({ type: z.literal('claim'), ...target }),
  z.strictObject({ type: z.literal('assign'), ...target, employeeId: id, branchId: id.nullable() }),
  z.strictObject({ type: z.literal('release'), ...target }),
  z.strictObject({ type: z.literal('en_route'), ...target }),
  z.strictObject({ type: z.literal('arrived'), ...target }),
])
export type DispatchAction = z.infer<typeof dispatchAction>

// The invitation is not authentication. Require an OTP proof for the invited number.
export const teamInvite = z.strictObject({
  inviteId: id, businessName: text(80), role: role.exclude(['owner']), expiresAt: isoTime,
})
export const joinAction = z.strictObject({ inviteId: id, accept: z.boolean() })

const device = z.enum(['ios', 'android', 'web'])
export const deviceAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('subscribe'), platform: device, token: text(8192) }),
  z.strictObject({ type: z.literal('unsubscribe'), deviceId: id }),
])
export const deviceReceipt = z.strictObject({ deviceId: id, enabled: z.boolean() })

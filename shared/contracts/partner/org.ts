import { z } from 'zod'
import { amount, currency, id, isoTime, text } from './common'

export const ROLES = ['owner', 'manager', 'agent', 'technician', 'viewer'] as const
export const role = z.enum(ROLES)
export type Role = z.infer<typeof role>

export const PERMISSIONS = [
  'requests.view',
  'offers.write',
  'execution.write',
  'business.write',
  'team.manage',
  'catalog.write',
  'assistant.manage',
  'reports.view',
  'support.write',
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const employee = z.strictObject({
  id,
  name: text(60, 2),
  /** WhatsApp number used to invite and verify; empty for an owner who registered by email. */
  phone: z.union([z.literal(''), text(20, 8)]),
  role,
  /** Empty means all branches. */
  branchIds: z.array(id).max(50),
  state: z.enum(['invited', 'active', 'disabled']),
})
export type Employee = z.infer<typeof employee>

export const branch = z.strictObject({
  id,
  name: text(60, 2),
  city: text(60),
  district: z.string().max(60),
  phone: z.string().max(20),
  active: z.boolean(),
})
export type Branch = z.infer<typeof branch>

export const service = z.strictObject({
  id,
  name: text(80, 2),
  unit: z.string().max(30),
  price: amount,
  /** Private: the lowest price the partner accepts. Never sent to customers. */
  minPrice: amount,
  currency,
  active: z.boolean(),
})
export type Service = z.infer<typeof service>

export const timeOff = z.strictObject({
  id,
  from: z.iso.date(),
  to: z.iso.date(),
  note: z.string().max(120),
  branchId: id.nullable(),
})
export type TimeOff = z.infer<typeof timeOff>

export const NOTIFICATION_KINDS = [
  'opportunity',
  'deadline',
  'negotiation',
  'approval',
  'execution',
  'rating',
  'system',
] as const
export const notification = z.strictObject({
  id,
  kind: z.enum(NOTIFICATION_KINDS),
  requestId: id.nullable(),
  at: isoTime,
  read: z.boolean(),
})
export type Notification = z.infer<typeof notification>

export const notificationPrefs = z.strictObject({
  whatsapp: z.boolean(),
  email: z.boolean(),
  muted: z.array(z.enum(NOTIFICATION_KINDS)),
})
export type NotificationPrefs = z.infer<typeof notificationPrefs>

export const ticket = z.strictObject({
  id,
  subject: text(100, 3),
  body: text(1000, 5),
  requestId: id.nullable(),
  state: z.enum(['open', 'answered', 'closed']),
  at: isoTime,
})
export type Ticket = z.infer<typeof ticket>

import { z } from 'zod'
import { amount, id, isoTime, text } from './common'

export const ESCALATIONS = [
  'below_min_price',
  'discount_over_limit',
  'unknown_service',
  'out_of_area',
  'over_capacity',
  'complaint',
  'attachment',
] as const
export type Escalation = (typeof ESCALATIONS)[number]

/**
 * Settings the partner delegates to the existing intelligence engine (server/intelligence).
 * The portal stores and displays them only; it does not run a model.
 */
export const assistantSettings = z.strictObject({
  enabled: z.boolean(),
  /** Auto-send is not available: every reply needs the partner's approval. */
  requireApproval: z.literal(true),
  maxDiscountPercent: z.number().min(0).max(90),
  minOrderValue: amount,
  negotiationTerms: z.string().max(600),
  availabilityNote: z.string().max(300),
  dailyCapacity: z.number().int().min(0).max(500),
  escalations: z.array(z.enum(ESCALATIONS)),
})
export type AssistantSettings = z.infer<typeof assistantSettings>

export const suggestion = z.strictObject({
  id,
  requestId: id,
  reply: text(600),
  price: amount.nullable(),
  /** Why a person must look at it, when any escalation rule matched. */
  escalations: z.array(z.enum(ESCALATIONS)),
  state: z.enum(['pending', 'approved', 'rejected']),
  at: isoTime,
  /** 'rules-preview' marks a simulated suggestion; only 'engine' comes from the model. */
  source: z.enum(['rules-preview', 'engine']),
})
export type Suggestion = z.infer<typeof suggestion>

export const decision = z.strictObject({
  id,
  at: isoTime,
  requestId: id.nullable(),
  action: z.enum(['suggested', 'escalated', 'approved', 'rejected', 'settings_changed']),
  actor: z.string().max(80),
  detail: z.string().max(200),
})
export type Decision = z.infer<typeof decision>

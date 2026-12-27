// The answers of shared/contracts/partner/phone.ts and phone-code.ts (feature/partner-portal at
// 13cf5ae), which this branch does not carry. Copied for the tests only, so they check what the
// portal accepts.
import { z } from 'zod'

const started = z.strictObject({
  link: z.string().regex(/^https:\/\/wa\.me\/\d{8,15}\?text=[^\s"<>]+$/),
  expiresAt: z.number().int().positive(),
})
const handoff = z.strictObject({
  phone: z.string().max(40),
  account: z
    .strictObject({
      name: z.string(),
      city: z.string(),
      service: z.string(),
      receiving: z.boolean(),
      consentedAt: z.string().nullable(),
      type: z.enum(['individual', 'establishment', 'company']).optional(),
    })
    .optional(),
  proof: z.strictObject({
    id: z.string().min(32).max(200),
    state: z.string().regex(/^[0-9a-f]{64}$/),
    expiresAt: z.number().int().positive(),
  }),
})
export const phoneStarted = (v: unknown) => started.safeParse(v).success
export const phoneHandoff = (v: unknown) => handoff.safeParse(v).success
const sent = z.strictObject({
  accepted: z.literal(true),
  challengeId: z.string().regex(/^[\w-]{16,128}$/),
  from: z.string().regex(/^[1-9]\d{7,14}$/),
  expiresAt: z.number().int().positive(),
  resendAt: z.number().int().positive(),
})
const proven = handoff.extend({ existing: z.boolean() })
export const phoneCodeSent = (v: unknown) => sent.safeParse(v).success
export const phoneCodeProof = (v: unknown) => proven.safeParse(v).success

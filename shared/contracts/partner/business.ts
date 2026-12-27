import { z } from 'zod'
import { attachment, id, isoTime, text } from './common'

export const ACCOUNT_TYPES = ['individual', 'establishment', 'company'] as const
export const accountType = z.enum(ACCOUNT_TYPES)
export type AccountType = z.infer<typeof accountType>

/** 0 = Sunday. A closed day has no hours. Times are local to the business (Asia/Riyadh). */
export const workingDay = z.strictObject({
  day: z.number().int().min(0).max(6),
  open: z.boolean(),
  from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
})
export type WorkingDay = z.infer<typeof workingDay>

export const coverageArea = z.strictObject({
  city: text(60),
  /** Empty means the whole city. */
  districts: z.array(text(60)).max(80),
})
export type CoverageArea = z.infer<typeof coverageArea>

export const contactChannels = z.strictObject({
  /** Empty when the partner registered by email. Changing it needs verification, never a patch. */
  whatsapp: z.string().max(20),
  phone: z.string().max(20),
  email: z.union([z.email().max(120), z.literal('')]),
  website: z.string().max(200),
  social: z.string().max(200),
})

export const VERIFICATION_STATES = ['unverified', 'pending', 'verified', 'rejected'] as const
export const verification = z.strictObject({
  /** Set by the backend only. Uploading a document never verifies anything by itself. */
  state: z.enum(VERIFICATION_STATES),
  documents: z.array(attachment).max(10),
  note: z.string().max(300),
})

export const business = z.strictObject({
  id,
  type: accountType,
  name: text(80, 2),
  description: z.string().max(600),
  logo: z.string().max(400_000),
  fields: z.array(text(60)).max(20),
  coverage: z.array(coverageArea).max(20),
  hours: z.array(workingDay).length(7),
  contacts: contactChannels,
  verification,
  /** Consent to receive opportunities, recorded with its time. */
  consentAt: isoTime.nullable(),
  receiving: z.boolean(),
  pausedReason: z.string().max(200),
  /** Ask before sharing the business number with a selected customer. */
  shareNumberWithCustomers: z.boolean(),
  plan: z.literal('free'),
  rating: z.strictObject({ average: z.number().min(0).max(5), count: z.number().int().nonnegative() }),
})
export type Business = z.infer<typeof business>

/** Fields a partner may edit. Verification, plan, rating and id are backend-owned. */
export const businessPatch = business
  .pick({
    type: true,
    name: true,
    description: true,
    logo: true,
    fields: true,
    coverage: true,
    hours: true,
    contacts: true,
    shareNumberWithCustomers: true,
  })
  .partial()
export type BusinessPatch = z.infer<typeof businessPatch>

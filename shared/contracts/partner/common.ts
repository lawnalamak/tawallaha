import { z } from 'zod'

export const id = z.string().min(1).max(80)
export const isoTime = z.iso.datetime()
export const text = (max: number, min = 1) => z.string().trim().min(min).max(max)

/** Same list the WhatsApp quote form accepts (server/wa/prices.ts). */
export const CURRENCIES = [
  'SAR',
  'AED',
  'KWD',
  'BHD',
  'QAR',
  'OMR',
  'EGP',
  'USD',
  'EUR',
  'GBP',
  'INR',
  'PKR',
  'BDT',
] as const
export const currency = z.enum(CURRENCIES)
export type Currency = z.infer<typeof currency>

export const amount = z.number().nonnegative().max(9_999_999.99).multipleOf(0.01)

/** Metadata only. The bytes are uploaded through a backend-issued URL, never inlined in commands. */
export const attachment = z.strictObject({
  id,
  name: text(160),
  type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
  /** Short-lived signed URL (or a local preview URL in the simulator). */
  url: z.string().max(400_000).optional(),
})
export type Attachment = z.infer<typeof attachment>

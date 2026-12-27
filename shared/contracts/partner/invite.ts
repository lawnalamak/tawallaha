/**
 * Invitation links for registered partners. The WhatsApp message carries
 * `<portal>#/invite/<code>`; the code alone grants nothing without a signed-in partner.
 */
import { z } from 'zod'
import { id } from './common'

export const inviteCode = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)
export const inviteOpen = z.strictObject({ code: inviteCode })
export const inviteTarget = z.strictObject({ requestId: id })
export type InviteTarget = z.infer<typeof inviteTarget>

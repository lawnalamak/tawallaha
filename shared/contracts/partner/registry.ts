/**
 * Private contract between the partner portal and the original partner registry on the WhatsApp
 * side (intelligence-engine, TA-15 and TA-17), spoken over the same Service Binding as whatsapp.ts.
 *
 *   POST https://wa.internal/v1/partner/find      { email }           -> registryFound
 *   POST https://wa.internal/v1/partner/register  registryRegister    -> registryRegistered
 *
 * The registry owns who a partner is. `email` is sent only after the portal has proven the person
 * controls it, and the registry holds only partners registered that way. An address typed into a
 * WhatsApp account is not proof: it never reaches the registry, reserves nothing and is merged
 * with nothing. `register` must apply a key once: the same key and address again return the same
 * partner. A refusal is a 4xx with { error: one of REGISTRY_REFUSALS }. Anything else means the
 * outcome is unknown.
 */
import { z } from 'zod'
import { loginEmail } from './auth'
import { accountType } from './business'
import { text } from './common'

export const registryPartner = z.strictObject({
  /** Opaque and stable. Never a phone number or derived from one. */
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  /** The address this partner proved, lower case. */
  email: loginEmail,
  type: accountType,
  name: text(80, 2),
  city: text(60),
  service: text(60),
})
export type RegistryPartner = z.infer<typeof registryPartner>

export const registryFind = z.strictObject({ email: loginEmail })

export const registryFound = z.strictObject({
  /** The partner who registered by proving this address, or null. */
  partner: registryPartner.nullable(),
  /** Sent as false since TA-17. The portal ignores it. */
  listed: z.boolean(),
})
export type RegistryFound = z.infer<typeof registryFound>

export const registryRegister = z.strictObject({
  key: z.string().min(1).max(200),
  email: loginEmail,
  type: accountType,
  name: text(32, 2),
  city: text(32, 2),
  service: text(32, 2),
  /** Agreed to keeping these details for the account. Not consent to receive requests. */
  consent: z.literal(true),
})
export type RegistryRegister = z.infer<typeof registryRegister>

export const registryRegistered = z.strictObject({ partner: registryPartner })

export const REGISTRY_REFUSALS = ['already_registered', 'invalid', 'rate_limited'] as const
export type RegistryRefusal = (typeof REGISTRY_REFUSALS)[number]

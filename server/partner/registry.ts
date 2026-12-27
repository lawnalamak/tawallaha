/**
 * The original partner registry, reached over the private contract of
 * shared/contracts/partner/registry.ts. The portal keeps no list of its own to fall back on.
 */
import type { ErrorCode } from '../../shared/contracts/partner'
import {
  registryFound,
  registryRegistered,
  type RegistryFound,
  type RegistryPartner,
  type RegistryRefusal,
  type RegistryRegister,
} from '../../shared/contracts/partner/registry'
import { callRecord, type Binding } from './binding'

export type { RegistryPartner }

export type PartnerRegistry = {
  /** A rejection that is not a PartnerError means the registry could not be asked. */
  find(email: string): Promise<RegistryFound>
  register(input: RegistryRegister): Promise<RegistryPartner>
}

const REFUSED: Record<RegistryRefusal, [ErrorCode, string]> = {
  already_registered: ['conflict', 'already_registered'],
  possible_duplicate: ['conflict', 'possible_duplicate'],
  invalid: ['invalid', 'invalid'],
  rate_limited: ['rate_limited', 'rate_limited'],
}

function sameAddress(partner: RegistryPartner | null, email: string) {
  if (partner && partner.email !== email) throw Error('the registry answered for another address')
}

export function bindingRegistry(
  binding: Binding,
  { timeoutMs = 5000 }: { timeoutMs?: number } = {},
): PartnerRegistry {
  return {
    async find(email) {
      const found = await callRecord(
        binding,
        'partner/find',
        { email },
        registryFound,
        REFUSED,
        timeoutMs,
      )
      sameAddress(found.partner, email)
      return found
    },
    async register(input) {
      const { partner } = await callRecord(
        binding,
        'partner/register',
        input,
        registryRegistered,
        REFUSED,
        timeoutMs,
      )
      sameAddress(partner, input.email)
      return partner
    },
  }
}

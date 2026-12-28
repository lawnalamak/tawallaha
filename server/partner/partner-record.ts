/**
 * The portal's record of a partner that WhatsApp verification has proven, or that the partner
 * registry holds. It takes what they know and invents nothing: everything else starts empty or
 * switched off.
 */
import { workspace, type AccountType } from '../../shared/contracts/partner'
import type { RegistryPartner } from '../../shared/contracts/partner/registry'
import { sha256 } from './secrets'
import type { BusinessRecord } from './store'

export type VerifiedPartner = {
  name: string
  city: string
  service: string
  /** Whether the partner is receiving opportunities now. */
  receiving: boolean
  /** When the partner agreed to receive opportunities, or null if the record does not say. */
  consentedAt: string | null
  type?: AccountType
}

const CLOSED_WEEK = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  day,
  open: false,
  from: '09:00',
  to: '18:00',
}))

export const businessIdOf = async (seed: string) => 'biz_' + (await sha256(seed)).slice(0, 24)

const registrySeed = (partnerId: string) => `registry:${partnerId}`
export const registeredIdOf = (partnerId: string) => businessIdOf(registrySeed(partnerId))

export async function newBusiness(whatsapp: string, account: VerifiedPartner) {
  return record(await businessIdOf(whatsapp), whatsapp, account.type ?? 'individual', account)
}

/** A partner who registered by email: no number, and no agreement yet to receive requests. */
export async function registeredBusiness(partner: RegistryPartner) {
  const { id, type, name, city, service } = partner
  const account = { name, city, service, receiving: false, consentedAt: null }
  const made = record(await registeredIdOf(id), '', type, account)
  return { ...made, registryId: id }
}

function record(
  id: string,
  whatsapp: string,
  type: AccountType,
  account: VerifiedPartner,
): BusinessRecord {
  const parsed = workspace.parse({
    business: {
      id,
      type,
      name: account.name,
      description: '',
      logo: '',
      fields: [account.service],
      coverage: [{ city: account.city, districts: [] }],
      hours: CLOSED_WEEK,
      contacts: { whatsapp, phone: '', email: '', website: '', social: '' },
      verification: { state: 'unverified', documents: [], note: '' },
      consentAt: account.consentedAt,
      receiving: account.receiving,
      pausedReason: '',
      shareNumberWithCustomers: true,
      plan: 'free',
      rating: { average: 0, count: 0 },
    },
    branches: [],
    employees: [
      {
        id: `${id}_e1`,
        name: account.name,
        phone: whatsapp,
        role: 'owner',
        branchIds: [],
        state: 'active',
      },
    ],
    services: [],
    timeOff: [],
    assistant: {
      enabled: false,
      requireApproval: true,
      maxDiscountPercent: 0,
      minOrderValue: 0,
      negotiationTerms: '',
      availabilityNote: '',
      dailyCapacity: 0,
      escalations: [],
    },
    suggestions: [],
    decisions: [],
    notifications: [],
    notificationPrefs: { whatsapp: Boolean(whatsapp), email: false, muted: [] },
    tickets: [],
    dataDeletionRequestedAt: null,
    loginEmail: null,
  })
  const { loginEmail: _loginEmail, ...stored } = parsed
  return stored
}

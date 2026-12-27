/**
 * The portal's record of a partner that WhatsApp verification has proven. It holds what that
 * verification knows and nothing invented: everything else starts empty or switched off.
 */
import { workspace } from '../../shared/contracts/partner'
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
}

const CLOSED_WEEK = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  day,
  open: false,
  from: '09:00',
  to: '18:00',
}))

export async function newBusiness(whatsapp: string, account: VerifiedPartner): Promise<BusinessRecord> {
  const id = 'biz_' + (await sha256(whatsapp)).slice(0, 24)
  const record = workspace.parse({
    business: {
      id,
      type: 'individual',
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
    notificationPrefs: { whatsapp: true, email: false, muted: [] },
    tickets: [],
    dataDeletionRequestedAt: null,
    loginEmail: null,
  })
  const { loginEmail: _loginEmail, ...stored } = record
  return stored
}

/** A new, unapproved partner that receives nothing until it consents. */
import type { Signup } from '../../../../../shared/contracts/partner'
import { hoursAll, iso, nextId, seed } from './seed'
import type { SimState } from './types'

export function createPartner(
  state: SimState,
  data: Omit<Signup, 'phone' | 'email'>,
  contact: { whatsapp: string; email: string },
  now: number,
) {
  const id = nextId('biz')
  const owner = `${id}_e1`
  const base = seed(now).businesses.biz_b
  state.businesses[id] = {
    ...base,
    business: {
      ...base.business,
      id,
      type: data.type,
      name: data.name,
      description: '',
      fields: [data.service],
      coverage: [{ city: data.city, districts: [] }],
      hours: hoursAll(),
      contacts: { ...contact, phone: '', website: '', social: '' },
      verification: { state: 'unverified', documents: [], note: '' },
      consentAt: null,
      receiving: false,
      rating: { average: 0, count: 0 },
    },
    branches: [],
    employees: [
      {
        id: owner,
        name: data.name,
        phone: contact.whatsapp,
        role: 'owner',
        branchIds: [],
        state: 'active',
      },
    ],
    services: [],
    notificationPrefs: contact.whatsapp
      ? base.notificationPrefs
      : { ...base.notificationPrefs, whatsapp: false, email: true },
    notifications: [{ id: nextId('nt'), kind: 'system', requestId: null, at: iso(now), read: false }],
  }
  return { businessId: id, employeeId: owner }
}

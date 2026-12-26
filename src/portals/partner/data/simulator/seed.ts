/**
 * Fictional demo data only. No real customer, business or phone number appears here; phone
 * numbers use the unassigned 96650000xxxx pattern.
 */
import type {
  Business,
  Branch,
  Employee,
  PartnerRequest,
  RequestEvent,
  RequestState,
  Service,
  Offer,
} from '../../../../../shared/contracts/partner'
import type { SimBusiness, SimRequest, SimState } from './types'

/** A made-up address already linked to the first demo business. */
export const DEMO_EMAIL = 'owner@demo.example'
/** Stand-ins for the codes a WhatsApp invitation link would carry. */
export const DEMO_INVITE = 'demo-invitation-000001'
export const DEMO_INVITE_EXPIRED = 'demo-invitation-old-01'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
export const iso = (ms: number) => new Date(ms).toISOString()

export const hoursAll = (from = '09:00', to = '21:00') =>
  Array.from({ length: 7 }, (_, day) => ({ day, open: day !== 5, from, to }))

type Theme = {
  category: string
  items: [title: string, need: string, price: number][]
}
export const THEMES: Record<string, Theme> = {
  ac: {
    category: 'تكييف وتبريد',
    items: [
      [
        'تنظيف مكيفين سبليت',
        'المكيف يطلع ريحة والتبريد ضعيف. عندي وحدتين سبليت في الصالة وغرفة النوم.',
        220,
      ],
      ['مكيف ما يبرد', 'مكيف شباك يشتغل بس الهواء حار من أمس.', 180],
      ['تركيب مكيف جديد', 'اشتريت مكيف ١٨ ألف وأحتاج تركيبه مع تمديد نحاس تقريبًا ٤ متر.', 350],
      ['تسريب ماء من المكيف', 'الوحدة الداخلية تنقط ماء على الجدار.', 150],
      ['صيانة دورية لمكتب', 'مكتب فيه ٦ وحدات ونبي صيانة دورية قبل الصيف.', 700],
    ],
  },
  print: {
    category: 'طباعة وإعلان',
    items: [
      ['تيشيرتات لفعالية', 'أحتاج ٤٠ تيشيرت قطن مطبوع عليها شعار الفعالية، مقاسات مختلطة.', 1400],
      ['رول أب لمعرض', 'رول أب مقاس ٨٥×٢٠٠ عدد ٣ مع التصميم.', 390],
      ['مخططات هندسية', 'طباعة ٢٥ لوحة A1 أبيض وأسود وتجليدها.', 180],
      ['ملصقات منتجات', '٥٠٠ ملصق دائري ٥ سم ورق لامع.', 160],
      ['بنر محل', 'بنر خارجي ٣×١ متر مع التركيب.', 420],
    ],
  },
  clean: {
    category: 'تنظيف',
    items: [
      ['تنظيف شقة بعد الدهان', 'شقة ٣ غرف وصالة تحتاج تنظيف كامل بعد الدهان.', 480],
      ['غسيل كنب', 'طقم كنب ٧ مقاعد.', 260],
      ['تنظيف خزان', 'خزان علوي سعة متوسطة يحتاج تنظيف وتعقيم.', 200],
    ],
  },
}

const CITIES: [string, string[]][] = [
  ['الرياض', ['النرجس', 'الملقا', 'الياسمين', 'العليا', 'قرطبة']],
  ['جدة', ['الروضة', 'السلامة']],
]

let counter = 0
export const nextId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`

export function event(
  type: RequestEvent['type'],
  at: number,
  by: RequestEvent['by'] = 'partner',
  text = '',
): RequestEvent {
  return { id: nextId('ev'), type, at: iso(at), by, text: text.slice(0, 600) }
}

export function makeOffer(price: number, now: number, over: Partial<Offer> = {}): Offer {
  return {
    id: nextId('of'),
    revision: 1,
    state: 'active',
    sentAt: iso(now - HOUR),
    form: 'quick',
    kind: 'total',
    price,
    currency: 'SAR',
    extras: [],
    startsAt: iso(now + DAY),
    durationMinutes: 90,
    terms: '',
    warranty: 'ضمان ١٤ يوم على الشغل',
    validUntil: iso(now + DAY),
    note: '',
    attachments: [],
    ...over,
  }
}

/** Builds one request that is already consistent with its state. */
export function makeRequest(
  businessId: string,
  theme: string,
  index: number,
  state: RequestState,
  now: number,
): SimRequest {
  const t = THEMES[theme] ?? THEMES.ac
  const [title, need, price] = t.items[index % t.items.length]
  const [city, districts] = CITIES[index % 7 === 0 ? 1 : 0]
  const received = now - (state === 'new' ? 6 : 40 + (index % 90)) * MINUTE - (index % 5) * HOUR
  const events: RequestEvent[] = [event('received', received, 'system')]
  const offers: Offer[] = []
  let appointment: PartnerRequest['appointment'] = null
  let discountRequest: PartnerRequest['discountRequest'] = null
  let rating: PartnerRequest['rating'] = null

  const offered = !['new', 'open', 'declined', 'expired', 'cancelled'].includes(state)
  if (state !== 'new') events.push(event('viewed', received + 3 * MINUTE))
  if (offered) {
    const won = !['offered', 'negotiating', 'closed'].includes(state)
    offers.push(
      makeOffer(price, now, {
        state: won ? 'accepted' : state === 'closed' ? 'not_selected' : 'active',
        sentAt: iso(received + 8 * MINUTE),
      }),
    )
    events.push(event('offer_sent', received + 8 * MINUTE))
    if (won) events.push(event('selected', received + 20 * MINUTE, 'customer'))
  }
  if (state === 'negotiating') {
    const message = 'ممكن سعر أقل؟ عندي عرض ثاني أقل شوي.'
    discountRequest = { at: iso(now - 12 * MINUTE), message, answered: false }
    events.push(event('discount_requested', now - 12 * MINUTE, 'customer', message))
  }
  const startsIn: Partial<Record<RequestState, number>> = {
    awaiting_approval: 26 * HOUR,
    scheduled: index % 2 === 0 ? 3 * HOUR : 2 * DAY,
    in_progress: -40 * MINUTE,
    awaiting_customer: -5 * HOUR,
    disputed: -1 * DAY,
    completed: -(2 + (index % 6)) * DAY,
  }
  const start = startsIn[state]
  if (start !== undefined) {
    appointment = { startsAt: iso(now + start), durationMinutes: 90, proposedStartsAt: null }
    if (state !== 'awaiting_approval')
      events.push(event('appointment_confirmed', received + 30 * MINUTE))
    if (['in_progress', 'awaiting_customer', 'disputed', 'completed'].includes(state))
      events.push(event('started', now + start))
    if (['awaiting_customer', 'disputed', 'completed'].includes(state))
      events.push(event('reported_done', now + start + HOUR))
  }
  if (state === 'disputed')
    events.push(event('disputed', now - 2 * HOUR, 'customer', 'التبريد رجع ضعيف بعد ساعتين.'))
  if (state === 'completed') {
    events.push(event('completed', now + start! + 2 * HOUR, 'customer'))
    if (index % 2 === 0) {
      rating = { stars: 4 + (index % 4 === 0 ? 1 : 0), comment: 'شغل مرتب وفي الموعد.' }
      events.push(event('rated', now + start! + 3 * HOUR, 'customer'))
    }
  }
  if (state === 'declined') events.push(event('declined', received + 9 * MINUTE))
  if (state === 'cancelled')
    events.push(event('cancelled', now - HOUR, 'customer', 'ألغى العميل الطلب.'))
  if (state === 'closed') events.push(event('closed', received + HOUR, 'system'))
  if (state === 'expired') events.push(event('expired', now - HOUR, 'system'))

  const selected = !['new', 'open', 'offered', 'negotiating', 'declined', 'expired', 'closed'].includes(
    state,
  )
  const phone = `96650000${String(1000 + (index % 9000))}`
  return {
    businessId,
    customer: {
      phone,
      location: `${city}، حي ${districts[index % districts.length]}، شارع تجريبي ${1 + (index % 40)}، مبنى ${10 + index}`,
      consentsPhone: index % 3 !== 0,
    },
    view: {
      id: `req_${businessId}_${index}`,
      reference: `TW-${String(2400 + index).padStart(4, '0')}${businessId.slice(-1).toUpperCase()}`,
      title,
      need,
      category: t.category,
      details: [{ label: 'العدد', value: String(1 + (index % 3)) }],
      area: { city, district: districts[index % districts.length] },
      wantedAt: index % 2 ? 'اليوم العصر' : 'خلال يومين',
      attachments: [],
      contact:
        selected && state !== 'cancelled' && index % 3 !== 0
          ? { phone, sharedAt: iso(received + 25 * MINUTE) }
          : null,
      exactLocation:
        selected && state !== 'cancelled' && state !== 'awaiting_approval' && index % 3 !== 0
          ? {
              label: `حي ${districts[index % districts.length]}، شارع تجريبي ${1 + (index % 40)}، مبنى ${10 + index}`,
              sharedAt: iso(received + 35 * MINUTE),
            }
          : null,
      branchId: null,
      state,
      receivedAt: iso(received),
      updatedAt: events[events.length - 1].at,
      respondBy:
        state === 'expired'
          ? iso(now - HOUR)
          : iso(now + (state === 'new' ? 5 * HOUR : 30 * MINUTE + (index % 5) * HOUR)),
      offers,
      discountRequest,
      appointment,
      proofs: [],
      rating,
      events,
    },
  }
}

const contacts = (n: number) => ({
  whatsapp: `96650000000${n}`,
  phone: '',
  email: `demo${n}@example.com`,
  website: '',
  social: '',
})

function makeBusiness(
  id: string,
  n: number,
  data: Partial<Business> & Pick<Business, 'name' | 'type' | 'fields'>,
  people: [string, Employee['role'], Employee['state']?][],
  branches: Branch[],
  services: Service[],
  now: number,
): SimBusiness {
  return {
    business: {
      id,
      description: '',
      logo: '',
      coverage: [{ city: 'الرياض', districts: [] }],
      hours: hoursAll(),
      contacts: contacts(n),
      verification: { state: 'unverified', documents: [], note: '' },
      consentAt: iso(now - 20 * DAY),
      receiving: true,
      pausedReason: '',
      shareNumberWithCustomers: true,
      plan: 'free',
      rating: { average: 0, count: 0 },
      ...data,
    },
    branches,
    employees: people.map(([name, role, state = 'active'], i) => ({
      id: `${id}_e${i + 1}`,
      name,
      phone: `9665000${n}00${i + 1}`,
      role,
      branchIds: role === 'technician' && branches[1] ? [branches[1].id] : [],
      state,
    })),
    services,
    timeOff: [],
    assistant: {
      enabled: false,
      requireApproval: true,
      maxDiscountPercent: 10,
      minOrderValue: 100,
      negotiationTerms: '',
      availabilityNote: '',
      dailyCapacity: 6,
      escalations: ['below_min_price', 'discount_over_limit', 'unknown_service', 'complaint'],
    },
    suggestions: [],
    decisions: [],
    notifications: [],
    notificationPrefs: { whatsapp: true, email: false, muted: [] },
    tickets: [],
    dataDeletionRequestedAt: null,
  }
}

const svc = (id: string, name: string, price: number, minPrice: number, unit: string): Service => ({
  id,
  name,
  unit,
  price,
  minPrice,
  currency: 'SAR',
  active: true,
})

/** One of every state, then extra fresh and finished ones. */
export const SEED_STATES: RequestState[] = [
  'new',
  'new',
  'new',
  'open',
  'offered',
  'offered',
  'negotiating',
  'awaiting_approval',
  'scheduled',
  'scheduled',
  'in_progress',
  'awaiting_customer',
  'disputed',
  'completed',
  'completed',
  'completed',
  'completed',
  'cancelled',
  'declined',
  'expired',
  'closed',
]

export function seed(now = Date.now()): SimState {
  const a = makeBusiness(
    'biz_a',
    1,
    {
      type: 'company',
      name: 'برودة الدار',
      fields: ['تكييف وتبريد', 'صيانة منزلية'],
      description: 'تركيب وصيانة وتنظيف المكيفات للمنازل والمكاتب. (نشاط تجريبي)',
      rating: { average: 4.6, count: 18 },
      verification: { state: 'verified', documents: [], note: '' },
    },
    [
      ['سامي (تجريبي)', 'owner'],
      ['ريم (تجريبي)', 'manager'],
      ['فهد (تجريبي)', 'technician'],
    ],
    [
      { id: 'br_a1', name: 'فرع النرجس', city: 'الرياض', district: 'النرجس', phone: '', active: true },
      { id: 'br_a2', name: 'فرع قرطبة', city: 'الرياض', district: 'قرطبة', phone: '', active: true },
    ],
    [
      svc('s1', 'تنظيف مكيف سبليت', 110, 90, 'للوحدة'),
      svc('s2', 'تركيب مكيف', 350, 300, 'للوحدة'),
      svc('s3', 'صيانة تسريب', 150, 120, 'للزيارة'),
    ],
    now,
  )
  const b = makeBusiness(
    'biz_b',
    2,
    {
      type: 'establishment',
      name: 'مطبعة المسار',
      fields: ['طباعة وإعلان'],
      description: 'طباعة ملابس وورق وبنرات. (نشاط تجريبي)',
    },
    [
      ['نورة (تجريبي)', 'owner'],
      ['ماجد (تجريبي)', 'viewer'],
    ],
    [],
    [svc('p1', 'تيشيرت قطن مطبوع', 35, 28, 'للقطعة'), svc('p2', 'رول أب', 130, 110, 'للقطعة')],
    now,
  )
  const requests = [
    ...SEED_STATES.map((s, i) => makeRequest('biz_a', 'ac', i, s, now)),
    ...(['new', 'open', 'offered', 'scheduled', 'completed', 'expired'] as const).map((s, i) =>
      makeRequest('biz_b', 'print', i, s, now),
    ),
  ]
  for (const r of requests)
    if (r.businessId === 'biz_a' && r.view.appointment)
      r.view.branchId = r.view.id.endsWith('9') ? 'br_a2' : 'br_a1'
  for (const biz of [a, b])
    biz.notifications = requests
      .filter(
        (r) =>
          r.businessId === biz.business.id &&
          ['new', 'negotiating', 'disputed', 'awaiting_approval'].includes(r.view.state),
      )
      .map((r) => ({
        id: nextId('nt'),
        kind:
          r.view.state === 'new'
            ? 'opportunity'
            : r.view.state === 'negotiating'
              ? 'negotiation'
              : r.view.state === 'disputed'
                ? 'execution'
                : 'approval',
        requestId: r.view.id,
        at: r.view.updatedAt,
        read: false,
      }))
  const mine = (state: RequestState) =>
    requests.find((r) => r.businessId === 'biz_a' && r.view.state === state)!.view
  const invite = (request: PartnerRequest, expiresAt: string) => ({
    businessId: 'biz_a',
    requestId: request.id,
    expiresAt,
  })
  return {
    version: 3,
    invites: {
      [DEMO_INVITE]: invite(mine('new'), iso(now + 6 * HOUR)),
      [DEMO_INVITE_EXPIRED]: invite(mine('expired'), iso(now - HOUR)),
    },
    businesses: { biz_a: a, biz_b: b },
    requests,
    session: null,
    receipts: {},
    emails: { [DEMO_EMAIL]: { businessId: 'biz_a', employeeId: a.employees[0].id } },
    challenges: {},
    sends: {},
    identity: null,
  }
}

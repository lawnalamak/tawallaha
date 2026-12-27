/**
 * خادم تجريبي داخل المتصفح. لا يبحث ولا يتواصل مع أحد ولا يفهم اللغة.
 * يحاكي أحداث الخادم فقط عندما يضغط المستخدم زر المحاكاة، وكل بياناته أمثلة.
 */
import {
  offerVersion,
  PROTOCOL_VERSION,
  type Account,
  type Command,
  type EmailStart,
  type EmailVerify,
  type EventType,
  type LinkStart,
  type LinkStatus,
  type Message,
  type Notification,
  type NotificationType,
  type Offer,
  type Request,
  type RequestStatus,
  type Snapshot,
} from '../../../../shared/contracts/personal'
import { GatewayError, type Gateway } from './gateway'

export type Storage = {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<unknown>
  del(key: string): Promise<void>
}

export type DemoStep = 'next' | 'problem'

export interface DemoGateway extends Gateway {
  readonly mode: 'demo'
  /** يقدّم الطلب خطوة واحدة كما لو أن الخادم أرسل أحداثًا. */
  simulate(requestId: string, step?: DemoStep): Promise<Snapshot>
  /** يحاكي وصول رمز التحقق من رقم المستخدم على واتساب. */
  simulateVerification(linkId: string, existing: boolean): Promise<void>
  /** لا يُرسل بريد في النسخة التجريبية، فيظهر الرمز على الشاشة. */
  demoCode(challengeId: string): Promise<string | undefined>
  /** يحمّل طلبات أمثلة لتجربة الشاشات. */
  seedExamples(): Promise<Snapshot>
}

type State = Snapshot & { seen: string[] }
type Link = { id: string; phone: string; expires: number; verified?: boolean; existing?: boolean }

/** حالة الضيف تحت KEY، ولكل حساب حالته المستقلة تحت KEY:<id>. */
const KEY = 'demo:state'
const SESSION = 'demo:session'
type Challenge = {
  id: string
  email: string
  code: string
  expires: number
  resendAt: number
  attempts: number
}
const hash = (value: string) => {
  let h = 2166136261
  for (const c of value) h = Math.imul(h ^ c.codePointAt(0)!, 16777619)
  return (h >>> 0).toString(36)
}
const uid = () => crypto.randomUUID()

export function emptySnapshot(): Snapshot {
  return {
    protocol: PROTOCOL_VERSION,
    revision: 0,
    account: null,
    messages: [],
    requests: [],
    results: [],
    offers: [],
    approvals: [],
    appointments: [],
    reminders: [],
    memory: [],
    notifications: [],
    preferences: { notifyChannel: 'app', mutedTypes: [], memoryEnabled: false },
    sessions: [],
  }
}

export function demoGateway(
  storage: Storage,
  options: { arabic: () => boolean; now?: () => number } = { arabic: () => true },
): DemoGateway {
  const now = options.now ?? Date.now
  const iso = (offset = 0) => new Date(now() + offset).toISOString()
  const say = (ar: string, en: string) => (options.arabic() ? ar : en)
  let queue: Promise<unknown> = Promise.resolve()

  const session = () => storage.get<string>(SESSION)
  const stateKey = async () => {
    const id = await session()
    return id ? KEY + ':' + id : KEY
  }
  const read = async (key?: string): Promise<State> =>
    (await storage.get<State>(key ?? (await stateKey()))) ?? { ...emptySnapshot(), seen: [] }

  /** التعديلات بالتسلسل حتى لا يضيع أمران متزامنان. */
  function change(work: (state: State) => void): Promise<Snapshot> {
    const next = queue.then(async () => {
      const key = await stateKey()
      const state = await read(key)
      work(state)
      state.revision++
      await storage.set(key, state)
      return view(state)
    })
    queue = next.catch(() => {})
    return next
  }

  const view = (state: State): Snapshot => {
    const { seen: _, ...snapshot } = structuredClone(state)
    for (const offer of snapshot.offers)
      if (offer.state === 'active' && offer.validUntil && Date.parse(offer.validUntil) < now())
        offer.state = 'expired'
    return snapshot
  }

  function reply(state: State, text: string, extra: Partial<Message> = {}) {
    state.messages.push({
      id: uid(),
      from: 'assistant',
      at: iso(),
      text,
      channel: 'app',
      attachments: [],
      cards: [],
      ...extra,
    })
  }

  function event(request: Request, type: EventType, status?: RequestStatus, note?: string) {
    request.events.push({ id: uid(), at: iso(), type, ...(note ? { note } : {}) })
    request.updatedAt = iso()
    if (status) request.status = status
  }

  function notify(state: State, type: NotificationType, request: Request, title: string, key: string) {
    if (state.preferences.mutedTypes.includes(type)) return
    if (state.notifications.some((n) => n.dedupeKey === key)) return
    const item: Notification = {
      id: uid(),
      dedupeKey: key,
      type,
      requestId: request.id,
      title,
      at: iso(),
      read: false,
    }
    state.notifications.unshift(item)
  }

  const find = <T extends { id: string }>(list: T[], id: string) => {
    const item = list.find((x) => x.id === id)
    if (!item) throw new GatewayError('not found', 'rejected')
    return item
  }

  const titleFrom = (text: string, kinds: string[]) => {
    // الروابط تبقى في الوصف ولا تملأ العنوان.
    const line = text
      .replace(/https?:\/\/\S+/g, '')
      .trim()
      .split('\n')[0]
      .trim()
    if (line) return line.length > 60 ? line.slice(0, 57) + '…' : line
    if (kinds.includes('audio')) return say('طلب بتسجيل صوتي', 'Voice request')
    if (kinds.includes('image')) return say('طلب بصورة', 'Photo request')
    return say('طلب بمرفق', 'Request with attachment')
  }

  function createRequest(state: State, text: string, kinds: string[]) {
    const request: Request = {
      id: uid(),
      ref: 'T-' + String(1001 + state.requests.length),
      title: titleFrom(text, kinds),
      detail: text.trim() || titleFrom(text, kinds),
      status: 'received',
      channel: 'app',
      createdAt: iso(),
      updatedAt: iso(),
      saved: false,
      events: [],
    }
    event(request, 'created')
    state.requests.unshift(request)
    return request
  }

  const live = (offer: Offer) =>
    offer.state === 'active' && !(offer.validUntil && Date.parse(offer.validUntil) < now())

  /** تغير العرض يبطل ما طُلبت الموافقة عليه منه. */
  function expireApprovals(state: State, offerId: string) {
    for (const a of state.approvals)
      if (a.offerId === offerId && a.state === 'pending') a.state = 'expired'
  }

  function addOffers(state: State, request: Request) {
    const make = (name: string, price: number, extra: Partial<Offer>): Offer => ({
      id: uid(),
      requestId: request.id,
      provider: { name, verified: false },
      price,
      currency: 'SAR',
      priceKind: 'total',
      fees: [],
      included: [],
      excluded: [],
      receivedAt: iso(),
      validUntil: iso(48 * 3600_000),
      state: 'active',
      saved: false,
      ...extra,
    })
    const offers = [
      make(say('مزود تجريبي أ', 'Sample provider A'), 280, {
        provider: {
          name: say('مزود تجريبي أ', 'Sample provider A'),
          rating: 4.6,
          ratingCount: 38,
          verified: true,
        },
        eta: say('اليوم خلال ٣ ساعات', 'Today, within 3 hours'),
        distanceKm: 6.2,
        warranty: say('ضمان ٣٠ يومًا على العمل', '30-day workmanship warranty'),
        included: [say('الكشف', 'Inspection'), say('أجرة العمل', 'Labour')],
        excluded: [say('قطع الغيار', 'Spare parts')],
        fees: [{ label: say('رسوم الزيارة', 'Visit fee'), amount: 50 }],
      }),
      make(say('مزود تجريبي ب', 'Sample provider B'), 350, {
        provider: {
          name: say('مزود تجريبي ب', 'Sample provider B'),
          rating: 4.2,
          ratingCount: 112,
          verified: false,
        },
        eta: say('غدًا صباحًا', 'Tomorrow morning'),
        distanceKm: 11,
        included: [
          say('الكشف', 'Inspection'),
          say('أجرة العمل', 'Labour'),
          say('قطع أساسية', 'Basic parts'),
        ],
        excluded: [say('القطع الكبيرة', 'Major parts')],
        terms: say('الإلغاء مجاني قبل الموعد بساعتين.', 'Free cancellation up to 2 hours before.'),
      }),
    ]
    state.offers.push(...offers)
  }

  function step(state: State, request: Request, kind: DemoStep) {
    const has = (type: EventType) => request.events.some((e) => e.type === type)
    const pending = state.approvals.find((a) => a.requestId === request.id && a.state === 'pending')
    if (['completed', 'cancelled', 'paused'].includes(request.status)) return
    if (kind === 'problem') {
      event(request, 'problem', 'problem', say('تعذر الوصول للمزود', 'Provider could not be reached'))
      notify(state, 'problem', request, request.title, 'problem:' + request.id)
      reply(
        state,
        say('تعذر الوصول لأحد المزودين. (محاكاة)', 'A provider could not be reached. (Simulated)'),
        {
          requestId: request.id,
        },
      )
      return
    }
    const negotiating = state.offers.find((o) => o.requestId === request.id && o.state === 'negotiating')
    if (negotiating) {
      negotiating.previousPrice = negotiating.price
      negotiating.price = Math.round(negotiating.price * 0.9)
      negotiating.state = 'active'
      expireApprovals(state, negotiating.id)
      event(request, 'offer_updated', 'offers', negotiating.provider.name)
      notify(
        state,
        'provider_reply',
        request,
        request.title,
        'reply:' + negotiating.id + request.events.length,
      )
      reply(
        state,
        say('رد المزود بسعر جديد. (محاكاة)', 'The provider replied with a new price. (Simulated)'),
        {
          requestId: request.id,
          cards: [{ type: 'offers', ref: request.id }],
        },
      )
      return
    }
    if (pending) return
    if (!has('understood')) {
      event(request, 'understood', 'received')
    } else if (!has('searching')) {
      event(request, 'searching', 'searching')
    } else if (!has('providers_found')) {
      event(request, 'providers_found', 'searching')
      state.results.push({
        id: uid(),
        requestId: request.id,
        kind: 'service',
        origin: 'web_search',
        title: say('نتيجة بحث تجريبية', 'Sample search result'),
        images: [],
        price: 250,
        currency: 'SAR',
        location: say('حي تجريبي', 'Sample district'),
        distanceKm: 4.5,
        rating: { value: 4.4, count: 21 },
        specs: [{ label: say('أوقات العمل', 'Hours'), value: say('٩ص – ٩م', '9am – 9pm') }],
        source: { name: say('مصدر تجريبي', 'Sample source'), url: 'https://example.com/' },
        updatedAt: iso(-86_400_000),
        availability: 'unknown',
        pros: [say('قريب منك', 'Close to you')],
        cons: [say('السعر غير مؤكد', 'Price not confirmed')],
        match: { level: 'medium', reasons: [say('يطابق نوع الخدمة', 'Matches the service type')] },
      })
      reply(
        state,
        say(
          'وجدت جهة من بحث عام. السعر غير مؤكد. (محاكاة)',
          'Found a listing from a general search. Price is not confirmed. (Simulated)',
        ),
        {
          requestId: request.id,
          cards: [{ type: 'results', ref: request.id }],
        },
      )
    } else if (
      !state.approvals.some(
        (a) => a.requestId === request.id && a.action === 'contact_provider' && a.state !== 'expired',
      )
    ) {
      const approvalId = uid()
      state.approvals.push({
        id: approvalId,
        requestId: request.id,
        action: 'contact_provider',
        summary: say(
          'نرسل وصف طلبك إلى مزودين ونطلب منهم عروضًا.',
          'Send your request description to providers and ask for quotes.',
        ),
        shares: [request.detail.slice(0, 200)],
        createdAt: iso(),
        state: 'pending',
      })
      event(request, 'approval_requested', 'searching')
      notify(state, 'approval_needed', request, request.title, 'approval:' + approvalId)
      reply(
        state,
        say(
          'أحتاج موافقتك قبل التواصل. (محاكاة)',
          'I need your approval before contacting anyone. (Simulated)',
        ),
        {
          requestId: request.id,
          cards: [{ type: 'approval', ref: approvalId }],
        },
      )
    } else if (has('sent') && !has('offer_received')) {
      addOffers(state, request)
      event(request, 'offer_received', 'offers')
      for (const offer of state.offers.filter((o) => o.requestId === request.id))
        notify(state, 'new_offer', request, request.title, 'offer:' + offer.id)
      reply(state, say('وصل عرضان. (محاكاة)', 'Two offers arrived. (Simulated)'), {
        requestId: request.id,
        cards: [{ type: 'offers', ref: request.id }],
      })
    } else if (has('offer_received') && !has('compared') && !has('confirmed')) {
      event(request, 'compared', 'offers')
    } else if (has('confirmed') && !has('started')) {
      event(request, 'started', 'in_progress')
      notify(state, 'status_changed', request, request.title, 'started:' + request.id)
    } else if (has('started') && !has('completed')) {
      event(request, 'completed', 'completed')
      for (const a of state.appointments) if (a.requestId === request.id) a.state = 'done'
      notify(state, 'completed', request, request.title, 'completed:' + request.id)
      reply(state, say('اكتمل الطلب. (محاكاة)', 'Request completed. (Simulated)'), {
        requestId: request.id,
      })
    } else if (request.status === 'problem') {
      event(request, 'searching', 'searching')
    }
  }

  function apply(state: State, command: Command) {
    switch (command.type) {
      case 'message.send': {
        const linked = command.requestId
          ? state.requests.find((r) => r.id === command.requestId)
          : undefined
        const request =
          linked ??
          createRequest(
            state,
            command.text,
            command.attachments.map((a) => a.kind),
          )
        state.messages.push({
          id: command.id,
          from: 'me',
          at: iso(),
          text: command.text,
          channel: 'app',
          requestId: request.id,
          ...(command.replyTo ? { replyTo: command.replyTo } : {}),
          attachments: command.attachments,
          cards: [],
          delivery: 'sent',
        })
        if (!linked)
          reply(
            state,
            say(
              'حفظت طلبك على هذا الجهاز برقم ' +
                request.ref +
                '. هذه نسخة تجريبية غير مربوطة بالخادم، فلن نبحث أو نتواصل مع أحد فعليًا.',
              'Saved on this device as ' +
                request.ref +
                '. This demo is not connected to a server, so nobody will be searched for or contacted.',
            ),
            { requestId: request.id },
          )
        else {
          event(linked, 'edited')
          reply(
            state,
            say(
              'أضفت رسالتك إلى الطلب ' + linked.ref + '.',
              'Added your message to ' + linked.ref + '.',
            ),
            {
              requestId: linked.id,
            },
          )
        }
        break
      }
      case 'request.edit': {
        const request = find(state.requests, command.requestId)
        request.detail = command.detail
        request.title = titleFrom(command.detail, [])
        event(request, 'edited')
        // تغيّر الوصف يبطل الموافقات المعلقة على النص القديم.
        for (const a of state.approvals)
          if (a.requestId === request.id && a.state === 'pending') {
            a.state = 'expired'
          }
        break
      }
      case 'request.pause':
      case 'request.resume':
      case 'request.cancel': {
        const request = find(state.requests, command.requestId)
        if (request.status === 'completed' || request.status === 'cancelled')
          throw new GatewayError('closed', 'rejected')
        if (command.type === 'request.pause') event(request, 'paused', 'paused')
        else if (command.type === 'request.resume') {
          const offers = state.offers.some((o) => o.requestId === request.id)
          const confirmed = request.events.some((e) => e.type === 'confirmed')
          event(request, 'resumed', confirmed ? 'confirmed' : offers ? 'offers' : 'received')
        } else {
          event(request, 'cancelled', 'cancelled')
          for (const a of state.approvals)
            if (a.requestId === request.id && a.state === 'pending') a.state = 'expired'
          for (const o of state.offers) if (o.requestId === request.id) o.state = 'withdrawn'
          for (const a of state.appointments) if (a.requestId === request.id) a.state = 'cancelled'
          for (const r of state.reminders) if (r.requestId === request.id) r.state = 'cancelled'
        }
        break
      }
      case 'request.save':
        find(state.requests, command.requestId).saved = command.saved
        break
      case 'request.budget': {
        const request = find(state.requests, command.requestId)
        request.budget = command.budget
        request.currency = 'SAR'
        event(request, 'edited')
        break
      }
      case 'request.alternatives': {
        const request = find(state.requests, command.requestId)
        reply(
          state,
          say(
            'سجلت طلبك لبدائل. يحتاج تنفيذه إلى الخادم.',
            'Noted that you want alternatives. This needs the server to run.',
          ),
          {
            requestId: request.id,
          },
        )
        break
      }
      case 'approval.decide': {
        const approval = find(state.approvals, command.approvalId)
        if (approval.state !== 'pending') break
        const request = find(state.requests, approval.requestId)
        approval.state = command.approve ? 'approved' : 'declined'
        event(request, 'approval_decided')
        for (const n of state.notifications) if (n.dedupeKey === 'approval:' + approval.id) n.read = true
        if (!command.approve) {
          if (approval.action === 'contact_provider')
            reply(state, say('تمام، لن أتواصل مع أحد.', 'Understood. I will not contact anyone.'), {
              requestId: request.id,
            })
          break
        }
        if (approval.action === 'contact_provider') event(request, 'sent', 'contacting')
        if (approval.action === 'book' && approval.offerId) {
          const offer = find(state.offers, approval.offerId)
          if (!live(offer) || offerVersion(offer) !== approval.offerVersion)
            throw new GatewayError('changed', 'rejected')
          for (const other of state.offers)
            if (other.requestId === request.id)
              other.state = other.id === offer.id ? 'accepted' : 'rejected'
          event(request, 'confirmed', 'confirmed', offer.provider.name)
          const start = new Date(now() + 2 * 86_400_000)
          start.setHours(10, 0, 0, 0)
          state.appointments.push({
            id: uid(),
            requestId: request.id,
            title: request.title + ' — ' + offer.provider.name,
            start: start.toISOString(),
            durationMin: 60,
            state: 'confirmed',
          })
          reply(
            state,
            say(
              'أكدنا الموعد. (محاكاة، لم يُحجز شيء فعليًا)',
              'Appointment confirmed. (Simulated, nothing was actually booked)',
            ),
            {
              requestId: request.id,
              cards: [{ type: 'appointment', ref: state.appointments.at(-1)!.id }],
            },
          )
        }
        break
      }
      case 'offer.action': {
        const offer = find(state.offers, command.offerId)
        const request = find(state.requests, offer.requestId)
        if (!live(offer) || offerVersion(offer) !== command.seen)
          throw new GatewayError('changed', 'rejected')
        if (command.action === 'reject') offer.state = 'rejected'
        else if (command.action === 'accept') {
          if (state.approvals.some((a) => a.offerId === offer.id && a.state === 'pending')) break
          // قبول جديد يلغي أي قبول معلّق لعرض آخر في نفس الطلب.
          for (const a of state.approvals)
            if (a.requestId === request.id && a.action === 'book' && a.state === 'pending')
              a.state = 'expired'
          const approvalId = uid()
          const total = offer.price + offer.fees.reduce((sum, f) => sum + f.amount, 0)
          state.approvals.push({
            id: approvalId,
            requestId: request.id,
            offerId: offer.id,
            offerVersion: offerVersion(offer),
            action: 'book',
            summary: say(
              'تأكيد الحجز مع ' +
                offer.provider.name +
                ' بمبلغ ' +
                total +
                ' ر.س. لا يوجد دفع داخل التطبيق.',
              'Book ' + offer.provider.name + ' for SAR ' + total + '. No payment happens in the app.',
            ),
            shares: [
              say('اسمك الأول', 'Your first name'),
              say('رقم جوالك', 'Your mobile number'),
              request.detail.slice(0, 200),
            ],
            createdAt: iso(),
            expiresAt: offer.validUntil,
            state: 'pending',
          })
          event(request, 'awaiting_confirmation')
          notify(state, 'approval_needed', request, request.title, 'approval:' + approvalId)
          reply(state, say('راجع ما سيُشارك ثم أكّد.', 'Check what will be shared, then confirm.'), {
            requestId: request.id,
            cards: [{ type: 'approval', ref: approvalId }],
          })
        } else {
          offer.state = 'negotiating'
          expireApprovals(state, offer.id)
          reply(
            state,
            say(
              'سأطلب من المزود ' +
                (command.target ? 'سعرًا قريبًا من ' + command.target + ' ر.س' : 'عرضًا أفضل') +
                '. (محاكاة)',
              'I will ask the provider for ' +
                (command.target ? 'a price near SAR ' + command.target : 'a better offer') +
                '. (Simulated)',
            ),
            { requestId: request.id },
          )
        }
        break
      }
      case 'offer.save':
        find(state.offers, command.offerId).saved = command.saved
        break
      case 'appointment.reschedule': {
        const item = find(state.appointments, command.appointmentId)
        // الموعد الجديد يبقى طلبًا حتى يؤكده المزود.
        item.start = command.start
        item.state = 'reschedule_requested'
        break
      }
      case 'appointment.cancel':
        find(state.appointments, command.appointmentId).state = 'cancelled'
        break
      case 'reminder.create':
        if (Date.parse(command.due) <= now()) throw new GatewayError('past time', 'rejected')
        state.reminders.push({
          id: command.id,
          note: command.note,
          due: command.due,
          repeat: command.repeat,
          delivery: command.delivery,
          ...(command.requestId ? { requestId: command.requestId } : {}),
          state: command.delivery === 'server' ? 'local_only' : 'scheduled',
        })
        break
      case 'reminder.cancel':
        find(state.reminders, command.reminderId).state = 'cancelled'
        break
      case 'memory.upsert': {
        if (!state.preferences.memoryEnabled) throw new GatewayError('memory off', 'rejected')
        const existing = command.itemId ? state.memory.find((m) => m.id === command.itemId) : undefined
        if (existing)
          Object.assign(existing, { category: command.category, value: command.value, updatedAt: iso() })
        else
          state.memory.push({
            id: command.id,
            category: command.category,
            value: command.value,
            source: 'stated',
            updatedAt: iso(),
          })
        break
      }
      case 'memory.delete':
        state.memory = command.itemId ? state.memory.filter((m) => m.id !== command.itemId) : []
        break
      case 'notification.read':
        for (const n of state.notifications)
          if (!command.notificationId || n.id === command.notificationId) n.read = true
        break
      case 'preferences.set':
        Object.assign(state.preferences, command.preferences)
        break
      case 'account.profile':
        if (!state.account) throw new GatewayError('no account', 'auth')
        if (command.name !== undefined) state.account.name = command.name || undefined
        if (command.city !== undefined) state.account.city = command.city || undefined
        break
      case 'session.revoke':
        state.sessions = state.sessions.filter((s) => s.current || s.id !== command.sessionId)
        break
      case 'message.report':
      case 'rating.submit':
        break
    }
  }

  return {
    mode: 'demo',
    load: async () => view(await read()),
    async send(command, owner) {
      if (owner !== undefined && owner !== ((await session()) ?? null))
        throw new GatewayError('identity changed', 'identity')
      return change((state) => {
        if (state.seen.includes(command.id)) return
        apply(state, command)
        state.seen = [...state.seen.slice(-499), command.id]
      })
    },
    async startEmail(email): Promise<EmailStart> {
      const address = email.trim().toLowerCase()
      const previous = await storage.get<Challenge>('demo:email')
      if (previous?.email === address && now() < previous.resendAt)
        throw new GatewayError('throttled', 'rejected')
      const random = crypto.getRandomValues(new Uint32Array(1))[0]
      const challenge: Challenge = {
        id: uid(),
        email: address,
        code: String(random % 1_000_000).padStart(6, '0'),
        expires: now() + 600_000,
        resendAt: now() + 60_000,
        attempts: 0,
      }
      await storage.set('demo:email', challenge)
      return {
        challengeId: challenge.id,
        expiresAt: new Date(challenge.expires).toISOString(),
        resendAt: new Date(challenge.resendAt).toISOString(),
      }
    },
    async demoCode(challengeId) {
      const challenge = await storage.get<Challenge>('demo:email')
      return challenge?.id === challengeId ? challenge.code : undefined
    },
    async verifyEmail(challengeId, code): Promise<EmailVerify> {
      const challenge = await storage.get<Challenge>('demo:email')
      if (!challenge || challenge.id !== challengeId || now() > challenge.expires)
        return { state: 'expired' }
      if (challenge.attempts >= 5) return { state: 'locked' }
      if (challenge.code !== code) {
        const attempts = challenge.attempts + 1
        await storage.set('demo:email', { ...challenge, attempts })
        return attempts >= 5 ? { state: 'locked' } : { state: 'invalid', attemptsLeft: 5 - attempts }
      }
      await storage.del('demo:email')
      const [name, domain] = challenge.email.split('@')
      const account: Account = {
        id: 'demo-email-' + hash(challenge.email),
        emailMasked: `${name.slice(0, 1)}•••@${domain}`.slice(0, 120),
        verified: true,
        hasWhatsAppHistory: false,
      }
      await storage.set(SESSION, account.id)
      const snapshot = await change((state) => {
        state.account ??= account
        state.sessions = [
          { id: uid(), label: say('هذا الجهاز', 'This device'), lastSeen: iso(), current: true },
        ]
      })
      return { state: 'verified', account: snapshot.account! }
    },
    simulate: (requestId, kind = 'next') =>
      change((state) => step(state, find(state.requests, requestId), kind)),
    async startLink(phone): Promise<LinkStart> {
      const link: Link = { id: uid(), phone, expires: now() + 600_000 }
      await storage.set('demo:link', link)
      const code = 'TW-' + link.id.slice(0, 6).toUpperCase()
      return {
        linkId: link.id,
        code,
        waUrl: 'https://wa.me/966530999475?text=' + encodeURIComponent(code),
        expiresAt: new Date(link.expires).toISOString(),
      }
    },
    async simulateVerification(linkId, existing) {
      const link = await storage.get<Link>('demo:link')
      if (link?.id === linkId) await storage.set('demo:link', { ...link, verified: true, existing })
    },
    async linkStatus(linkId): Promise<LinkStatus> {
      const link = await storage.get<Link>('demo:link')
      if (!link || link.id !== linkId || link.expires < now()) return { state: 'expired' }
      if (!link.verified) return { state: 'pending' }
      const account: Account = {
        id: 'demo-account',
        phoneMasked: '•••• ' + link.phone.slice(-4),
        verified: true,
        hasWhatsAppHistory: !!link.existing,
        ...(link.existing
          ? { name: say('سارة (مثال)', 'Sara (sample)'), city: say('الرياض', 'Riyadh') }
          : {}),
      }
      await storage.set(SESSION, account.id)
      await change((state) => {
        state.account = account
        state.sessions = [
          { id: uid(), label: say('هذا الجهاز', 'This device'), lastSeen: iso(), current: true },
        ]
        if (link.existing && !state.requests.some((r) => r.channel === 'whatsapp')) {
          const request = createRequest(
            state,
            say('مثال: أبي فني مكيف في حي الملقا', 'Sample: I need an AC technician'),
            [],
          )
          request.channel = 'whatsapp'
          event(request, 'understood')
          state.messages.push({
            id: uid(),
            from: 'me',
            at: iso(-3600_000),
            text: request.detail,
            channel: 'whatsapp',
            requestId: request.id,
            attachments: [],
            cards: [],
          })
        }
      })
      await storage.del('demo:link')
      return { state: 'verified', account }
    },
    async seedExamples() {
      return change((state) => {
        if (state.requests.length) return
        const request = createRequest(
          state,
          say('مثال: مكيف الصالة ما يبرد', 'Sample: the living room AC is not cooling'),
          [],
        )
        state.messages.push({
          id: uid(),
          from: 'me',
          at: iso(),
          text: request.detail,
          channel: 'app',
          requestId: request.id,
          attachments: [],
          cards: [],
          delivery: 'sent',
        })
        for (let i = 0; i < 4; i++) step(state, request, 'next')
      })
    },
    async unlink() {
      // الخروج من حساب يبقي بياناته في «الخادم»؛ الضيف لا خادم له فتُمسح.
      if (await session()) await storage.del(SESSION)
      else await storage.del(KEY)
      await storage.del('demo:link')
    },
    async deleteAccount() {
      await storage.del(await stateKey())
      await storage.del(SESSION)
      await storage.del('demo:link')
    },
  }
}

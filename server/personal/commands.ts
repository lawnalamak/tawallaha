/** أوامر التطبيق. كل أمر يعدّل حالة صاحب الجلسة فقط، وما لا يوجد يُرفض. */
import {
  offerVersion,
  type Attachment,
  type Command,
  type Message,
  type Offer,
} from '../../shared/contracts/personal/index.js'
import type { Storage } from './env.js'
import { fileMeta, stored } from './files.js'
import { append, event, messages, now } from './records.js'
import type { Profile, State } from './state.js'

export class Rejected extends Error {
  constructor(
    readonly reason: string,
    readonly status = 400,
  ) {
    super(reason)
  }
}

export type Report = Record<string, unknown>
export type Context = {
  db: Storage
  profile: Profile
  state: State
  perHour: number
  /** بلاغ أو تقييم يُرسل لصندوق المراجعة بعد الحفظ. */
  report?: Report
}

const HOUR = 3_600_000

function find<T extends { id: string }>(items: T[], id: string): T {
  const item = items.find((entry) => entry.id === id)
  if (!item) throw new Rejected('not_found')
  return item
}

/** لا يُنفَّذ شيء إلا على عرض قائم هو نفسه الذي رآه المستخدم. */
function unchanged(offer: Offer | undefined, seen: string | undefined) {
  if (
    !offer ||
    offer.state !== 'active' ||
    (offer.validUntil && Date.parse(offer.validUntil) < Date.now()) ||
    offerVersion(offer) !== seen
  )
    throw new Rejected('changed')
}

async function send(context: Context, command: Extract<Command, { type: 'message.send' }>) {
  const { db, state } = context
  const text = command.text.trim()
  if (!text && !command.attachments.length) throw new Rejected('empty')
  const at = Date.now()
  state.sent = (state.sent ?? []).filter((time) => at - time < HOUR)
  if (state.sent.length >= context.perHour || state.queue.length >= 10)
    throw new Rejected('throttled', 429)
  state.sent.push(at)
  if (command.requestId) find(state.requests, command.requestId)

  const attachments: Attachment[] = []
  const files: string[] = []
  for (const item of command.attachments) {
    // الموقع والرابط بيانات بحتة؛ غيرهما يجب أن يكون مرفوعًا لهذا الحساب.
    if (item.kind === 'location' || item.kind === 'link') attachments.push(item)
    else {
      const meta = await fileMeta(db, item.id)
      if (!meta) throw new Rejected('unknown_attachment')
      attachments.push(stored(item.id, meta, item))
      files.push(item.id)
    }
  }
  const message: Message = {
    id: command.id,
    from: 'me',
    at: now(),
    text,
    channel: 'app',
    attachments,
    cards: [],
    delivery: 'sent',
    ...(command.requestId ? { requestId: command.requestId } : {}),
    ...(command.replyTo ? { replyTo: command.replyTo } : {}),
  }
  await append(db, state, message)
  const extras = attachments.flatMap((a) =>
    a.kind === 'location'
      ? [`[موقع: ${a.lat},${a.lng}]`]
      : a.kind === 'link'
        ? [`[رابط: ${a.url}]`]
        : [],
  )
  state.queue.push({
    id: command.id,
    text: [text, ...extras].filter(Boolean).join('\n').slice(0, 4000),
    requestId: command.requestId,
    attempts: 0,
    ...(files.length ? { files } : {}),
  })
}

export async function apply(context: Context, command: Command) {
  const { db, profile, state } = context
  switch (command.type) {
    case 'message.send':
      return send(context, command)
    case 'request.edit': {
      const request = find(state.requests, command.requestId)
      request.detail = command.detail
      request.title = command.detail.slice(0, 200)
      const task = state.tasks.find((t) => t.id === request.id)
      if (task) Object.assign(task, { goal: request.title, updatedAt: now() })
      event(request, 'edited')
      // تغيّر الوصف يبطل الموافقات المعلقة على النص القديم.
      for (const a of state.approvals)
        if (a.requestId === request.id && a.state === 'pending') a.state = 'expired'
      return
    }
    case 'request.pause':
    case 'request.resume':
    case 'request.cancel': {
      const request = find(state.requests, command.requestId)
      if (request.status === 'completed' || request.status === 'cancelled') throw new Rejected('closed')
      const task = state.tasks.find((t) => t.id === request.id)
      if (command.type === 'request.pause') {
        if (task) task.status = 'waiting'
        event(request, 'paused', 'paused')
      } else if (command.type === 'request.resume') {
        if (task) task.status = 'open'
        const offers = state.offers.some((o) => o.requestId === request.id && o.state === 'active')
        const confirmed = request.events.some((e) => e.type === 'confirmed')
        event(request, 'resumed', confirmed ? 'confirmed' : offers ? 'offers' : 'received')
      } else {
        state.tasks = state.tasks.filter((t) => t.id !== request.id)
        event(request, 'cancelled', 'cancelled')
        for (const a of state.approvals)
          if (a.requestId === request.id && a.state === 'pending') a.state = 'expired'
        for (const o of state.offers) if (o.requestId === request.id) o.state = 'withdrawn'
        for (const a of state.appointments) if (a.requestId === request.id) a.state = 'cancelled'
        for (const r of state.reminders) if (r.requestId === request.id) r.state = 'cancelled'
      }
      return
    }
    case 'request.save':
      find(state.requests, command.requestId).saved = command.saved
      return
    case 'request.budget': {
      const request = find(state.requests, command.requestId)
      request.budget = command.budget
      request.currency = 'SAR'
      const task = state.tasks.find((t) => t.id === request.id)
      if (task) {
        Object.assign(task.constraints, { budget: String(command.budget), currency: 'SAR' })
        task.updatedAt = now()
      }
      event(request, 'edited')
      return
    }
    case 'request.alternatives': {
      const request = find(state.requests, command.requestId)
      if (state.queue.length >= 10) throw new Rejected('throttled', 429)
      state.queue.push({
        id: command.id,
        text: 'ابحث عن بدائل أخرى: ' + request.title,
        requestId: request.id,
        attempts: 0,
      })
      return
    }
    // Booking and negotiation require separate consent and are not live; a stale offer is refused first.
    case 'approval.decide': {
      const approval = find(state.approvals, command.approvalId)
      if (command.approve && approval.offerId)
        unchanged(
          state.offers.find((offer) => offer.id === approval.offerId),
          approval.offerVersion,
        )
      throw new Rejected('unavailable')
    }
    case 'offer.action':
      unchanged(find(state.offers, command.offerId), command.seen)
      throw new Rejected('unavailable')
    case 'offer.save':
      find(state.offers, command.offerId).saved = command.saved
      return
    case 'appointment.reschedule': {
      const item = find(state.appointments, command.appointmentId)
      // الموعد الجديد يبقى طلبًا حتى يؤكده المزود.
      item.start = command.start
      item.state = 'reschedule_requested'
      return
    }
    case 'appointment.cancel':
      find(state.appointments, command.appointmentId).state = 'cancelled'
      return
    case 'reminder.create': {
      if (Date.parse(command.due) <= Date.now()) throw new Rejected('past')
      if (state.reminders.filter((r) => r.state === 'scheduled').length >= 100)
        throw new Rejected('limit')
      if (command.requestId) find(state.requests, command.requestId)
      state.reminders = [
        ...state.reminders.slice(-199),
        {
          id: command.id,
          note: command.note,
          due: command.due,
          repeat: command.repeat,
          delivery: command.delivery,
          ...(command.requestId ? { requestId: command.requestId } : {}),
          state: 'scheduled',
        },
      ]
      return
    }
    case 'reminder.cancel':
      find(state.reminders, command.reminderId).state = 'cancelled'
      return
    case 'memory.upsert': {
      if (!state.preferences.memoryEnabled) throw new Rejected('memory_off')
      const value = { category: command.category, value: command.value, updatedAt: now() }
      if (command.itemId) Object.assign(find(state.memory, command.itemId), value)
      else if (state.memory.length >= 100) throw new Rejected('limit')
      else state.memory.push({ id: command.id, source: 'stated', ...value })
      return
    }
    case 'memory.delete':
      state.memory = command.itemId ? state.memory.filter((m) => m.id !== command.itemId) : []
      return
    case 'notification.read':
      for (const n of state.notifications)
        if (!command.notificationId || n.id === command.notificationId) n.read = true
      return
    case 'preferences.set':
      Object.assign(state.preferences, command.preferences)
      return
    case 'account.profile':
      if (command.name !== undefined) profile.name = command.name.trim() || undefined
      if (command.city !== undefined) profile.city = command.city.trim() || undefined
      await db.put('profile', profile)
      return
    case 'session.revoke':
      state.sessions = state.sessions.filter((s) => s.id !== command.sessionId)
      return
    case 'message.report': {
      const reported = (await messages(db, 300)).find(([, m]) => m.id === command.messageId)?.[1]
      if (!reported || reported.from === 'me') throw new Rejected('not_found')
      context.report = {
        kind: 'report',
        reason: command.reason,
        messageId: command.messageId,
        text: reported.text,
      }
      return
    }
    case 'rating.submit':
      context.report = { kind: 'rating', stars: command.stars, comment: command.comment }
  }
}

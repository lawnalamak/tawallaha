/** عمليات صغيرة على ما يُحفظ للحساب: الرسائل والطلبات وأحداثها. */
import type {
  EventType,
  Message,
  Request,
  RequestStatus,
} from '../../shared/contracts/personal/index.js'
import type { Storage } from './env.js'
import type { State } from './state.js'

export const now = () => new Date().toISOString()
const key = (seq: number) => 'm:' + String(seq).padStart(12, '0')

/** context: ما يفهمه المساعد من الرسالة (نص صوت أو وصف صورة)، ولا يُرسل للتطبيق. */
export type StoredMessage = Message & { context?: string }

export async function append(db: Storage, state: State, message: Message) {
  await db.put(key(++state.seq), message)
}

export async function messages(db: Storage, limit: number) {
  const stored = await db.list<StoredMessage>({ prefix: 'm:', reverse: true, limit })
  return [...stored].reverse()
}

export function event(request: Request, type: EventType, status?: RequestStatus, note?: string): void {
  const at = now()
  request.events = [
    ...request.events.slice(-49),
    { id: crypto.randomUUID(), at, type, ...(note ? { note: note.slice(0, 200) } : {}) },
  ]
  request.updatedAt = at
  if (status) request.status = status
}

export function createRequest(state: State, id: string, title: string, detail: string): Request {
  const at = now()
  state.refs = (state.refs ?? 0) + 1
  const request: Request = {
    id,
    ref: 'TW-' + String(state.refs).padStart(4, '0'),
    title: title.trim().slice(0, 200),
    detail: detail.slice(0, 8000),
    status: 'received',
    channel: 'app',
    createdAt: at,
    updatedAt: at,
    saved: false,
    events: [],
  }
  event(request, 'created')
  state.requests = [...state.requests.slice(-199), request]
  return request
}

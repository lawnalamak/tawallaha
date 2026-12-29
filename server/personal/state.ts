/** شكل ما يُحفظ لكل حساب. */
import type {
  Appointment,
  Approval,
  DeviceSession,
  MemoryItem,
  Notification,
  Offer,
  Preferences,
  Reminder,
  Request,
  Result,
} from '../../shared/contracts/personal/index.js'
import type { Task } from '../intelligence/contracts/index.js'

export type Profile = {
  registeredAt?: number
  id: string
  /** اسم حارس الهوية (بريد أو رقم) ليُنسى عند الحذف. */
  identity: string
  emailMasked?: string
  phoneMasked?: string
  phoneIdentity?: string
  reviewer?: boolean
  name?: string
  city?: string
}
export type Session = Omit<DeviceSession, 'current'> & { hash: string }
export type State = {
  groups?: import('./partners').Invitation[]
  quoteAttempts?: number[]
  quotesUnavailable?: boolean
  revision: number
  seq: number
  sessions: Session[]
  requests: Request[]
  results: Result[]
  offers: Offer[]
  approvals: Approval[]
  appointments: Appointment[]
  reminders: Reminder[]
  memory: MemoryItem[]
  notifications: Notification[]
  preferences: Preferences
  /** أوامر نُفذت، حتى لا تُنفذ مرتين عند إعادة الإرسال. */
  done: string[]
  /** مهام محرك الذكاء، وكل مهمة تقابل طلبًا في التطبيق بالمعرّف نفسه. */
  tasks: Task[]
  /** مهمة أُضيفت داخل طلب قائم: معرّفها ← معرّف طلبها. غيرها طلبها بمعرّفها. */
  taskRequest?: Record<string, string>
  language?: string
  /** رسائل تنتظر رد المساعد. */
  queue: Job[]
  /** عداد أرقام الطلبات، وأوقات رسائل الساعة الأخيرة. */
  refs?: number
  sent?: number[]
}
export type Job = { id: string; text: string; requestId?: string; attempts: number; files?: string[] }

export const emptyState = (): State => ({
  revision: 0,
  seq: 0,
  sessions: [],
  requests: [],
  results: [],
  offers: [],
  approvals: [],
  appointments: [],
  reminders: [],
  memory: [],
  notifications: [],
  preferences: { notifyChannel: 'app', mutedTypes: [], memoryEnabled: false },
  done: [],
  tasks: [],
  queue: [],
})

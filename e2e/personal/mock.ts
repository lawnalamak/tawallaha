/** خادم وهمي لبناء الإنتاج: حسابان، رسائل وطلبات، ويحجز الردود ليتأخر وصولها. */
import { expect, type Page, type Route } from '@playwright/test'
import {
  commandSchema,
  PROTOCOL_VERSION,
  snapshotSchema,
  type Command,
  type Message,
  type Request,
  type Snapshot,
} from '../../shared/contracts/personal'

export const AT = '2027-01-10T08:00:00.000Z'

export const request = (id: string, title: string, extra: Partial<Request> = {}): Request => ({
  id,
  ref: 'TW-' + id.slice(1),
  title,
  detail: title,
  status: 'received',
  channel: 'app',
  createdAt: AT,
  updatedAt: AT,
  saved: false,
  events: [],
  ...extra,
})

export const message = (id: string, text: string, extra: Partial<Message> = {}): Message => ({
  id,
  from: 'me',
  at: AT,
  text,
  channel: 'app',
  attachments: [],
  cards: [],
  delivery: 'sent',
  ...extra,
})

export function account(id: string, extra: Partial<Snapshot> = {}): Snapshot {
  return snapshotSchema.parse({
    protocol: PROTOCOL_VERSION,
    revision: 1,
    account: { id, emailMasked: id + '•••@example.com', verified: true },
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
    ...extra,
  })
}

export async function mock(page: Page, snapshots: Record<string, Snapshot>) {
  type Held = { path: string; release: () => Promise<void> }
  const state = {
    session: 'a' as string | null,
    /** عدد الطلبات القادمة لهذا المسار التي تُحجز بردها كما كان وقت وصولها. */
    hold: {} as Record<string, number>,
    held: [] as Held[],
    commands: [] as Command[],
    snapshots,
  }
  const reply = async (route: Route, path: string, status: number, body: unknown) => {
    const json = structuredClone(body) as object
    const release = () => route.fulfill({ status, json }).catch(() => {})
    if (!state.hold[path]) return release()
    state.hold[path]--
    state.held.push({ path, release })
  }
  await page.addInitScript(() => localStorage.setItem('tw.welcomed', '1'))
  await page.route('**/api/personal/**', async (route) => {
    const call = route.request()
    const path = new URL(call.url()).pathname.replace('/api/personal', '')
    if (!state.session) return reply(route, path, 401, {})
    const snapshot = snapshots[state.session]
    if (path !== '/commands') return reply(route, path, 200, snapshot)
    if (call.headers()['x-tawallaha-account'] !== state.session) return reply(route, path, 409, {})
    const command = commandSchema.parse(call.postDataJSON())
    state.commands.push(command)
    if (command.type === 'message.send') {
      const { id, text, attachments, requestId, replyTo } = command
      snapshot.messages.push(message(id, text, { attachments, requestId, replyTo }))
      snapshot.revision++
    }
    return reply(route, path, 200, snapshot)
  })
  return state
}

/** يطلب التطبيق لقطة جديدة كما يفعل عند عودة الشبكة. */
export const refresh = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
export const held = (api: Awaited<ReturnType<typeof mock>>, count: number) =>
  expect.poll(() => api.held.length).toBe(count)

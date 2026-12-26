/** تذكيرات الخادم: تظهر رسالة في المحادثة وقت موعدها. لا تصل إشعارًا والتطبيق مغلق. */
import { textFor } from './copy.js'
import type { Storage } from './env.js'
import { append, now } from './records.js'
import type { State } from './state.js'

const DAY = 86_400_000
const pending = (state: State) =>
  state.reminders.filter((r) => r.delivery === 'server' && r.state === 'scheduled')

export const nextDue = (state: State) =>
  Math.min(...pending(state).map((r) => Date.parse(r.due)), Number.POSITIVE_INFINITY)

export async function fire(db: Storage, state: State) {
  let fired = false
  for (const reminder of pending(state)) {
    let due = Date.parse(reminder.due)
    if (due > Date.now()) continue
    await append(db, state, {
      id: crypto.randomUUID(),
      from: 'system',
      at: now(),
      text: textFor(state.language, reminder.note).reminder(reminder.note),
      channel: 'app',
      attachments: [],
      cards: [],
      ...(reminder.requestId ? { requestId: reminder.requestId } : {}),
    })
    if (reminder.repeat === 'none') reminder.state = 'sent'
    else {
      const step = reminder.repeat === 'daily' ? DAY : 7 * DAY
      while (due <= Date.now()) due += step
      reminder.due = new Date(due).toISOString()
    }
    fired = true
  }
  return fired
}

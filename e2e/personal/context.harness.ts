/** أدوات فحصي عزل السياق: إرسال رسالة وجمع ما خرج إلى النموذج أثناءها وحدها. */
import assert from 'node:assert/strict'
import { snapshotSchema, type Snapshot } from '../../shared/contracts/personal'
import { until, type Client, type Server } from './api.harness'

export type Turn = {
  /** أجسام كل ما طُلب من النموذج في هذا الدور، بالترتيب. */
  bodies: any[]
  /** الأجسام نفسها نصًا، للبحث عن علامة أينما وردت. */
  calls: string[]
  /** حمولة محرك الفهم وحده. */
  data: { message: string; history: unknown[]; tasks: any[] }[]
  reply: Snapshot['messages'][number]
}

export async function snapshot(c: Client): Promise<Snapshot> {
  const r = await c.get('/snapshot')
  assert.equal(r.status, 200, r.raw)
  return snapshotSchema.parse(r.json)
}

/** يرسل رسالة وينتظر ردها. */
export async function turn(srv: Server, c: Client, text: string, requestId?: string): Promise<Turn> {
  const from = srv.fake.ai.length
  const id = crypto.randomUUID()
  const sent = await c.post('/commands', {
    id,
    type: 'message.send',
    text,
    attachments: [],
    ...(requestId ? { requestId } : {}),
  })
  assert.equal(sent.status, 200, sent.raw)
  const done = await until(
    () => snapshot(c),
    (s) => s.messages.some((m) => m.replyTo === id),
  )
  const bodies = srv.fake.ai.slice(from).map((call) => call.body)
  const data = bodies
    .map((body) => String(body.input))
    .filter((input) => input.includes('<data>\n'))
    .map((input) => JSON.parse(input.split('<data>\n')[1].split('\n</data>')[0]))
  return {
    bodies,
    calls: bodies.map((body) => JSON.stringify(body)),
    data,
    reply: done.messages.find((m) => m.replyTo === id)!,
  }
}

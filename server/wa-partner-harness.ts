// Shared fixtures for the partner-portal suites: the real worker inside workerd (Miniflare).
// Rooms are seeded directly. Nothing leaves the machine: Graph and the model are intercepted.
import { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { resolve } from 'node:path'
import { build, type BuildOptions } from 'esbuild'
import { Miniflare } from 'miniflare'
import { waApplied, waList } from '../shared/contracts/partner/whatsapp'

export const A = '966500000001'
export const B = '966500000002'
export const OUTSIDE = '966500000009'
export const CUSTOMER = '966511111111'
export const hour = 3600000
export const hex = (c: string) => c.repeat(32)
const settings = {
  WABA_ID: '11',
  PHONE_ID: '22',
  META_APP_SECRET: 'fixture-sign',
  WA_VERIFY_TOKEN: 'fixture-verify',
  WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai',
  OPENAI_MODEL: 'test',
  GRAPH_VERSION: 'v24.0',
  PILOT: 'on',
  PILOT_SENDERS: A + ',' + B,
  REPLY_MODE: 'assistant',
  PARTNER_NETWORK: 'on',
  TASKS_ORIGIN: 'https://pilot.example',
}

export const bundle = async (options: BuildOptions) =>
  (await build({ bundle: true, write: false, format: 'esm', target: 'es2022', ...options }))
    .outputFiles![0].text

/** The real worker, plus a test-only door to put and read a room's record. */
const SEEDED = `
import worker, { PilotChat, partnerRequests } from './server/wa/worker'
export default worker
export { partnerRequests }
export class Seeded extends PilotChat {
  constructor(state, env) { super(state, env); this.store = state.storage }
  async fetch(req) {
    const url = new URL(req.url)
    if (url.hostname !== 'test.internal') {
      // Only the first matching call waits; later ones pass, so a test can let a rival win.
      if (this.failing === url.pathname) return new Response(null, { status: 500 })
      if (this.gate === url.pathname) {
        this.gate = undefined
        this.held = true
        while (!this.open) await new Promise((r) => setTimeout(r, 10))
      }
      return super.fetch(req)
    }
    if (url.pathname === '/raw') {
      const k = url.searchParams.get('key')
      if (req.method === 'PUT') { await this.store.put(k, await req.json()); return new Response() }
      return Response.json(k ? ((await this.store.get(k)) ?? null) : Object.fromEntries(await this.store.list()))
    }
    if (url.pathname === '/put') { await this.store.put('thread', await req.json()); return new Response() }
    if (url.pathname === '/wake') { await this.store.setAlarm(Date.now()); return new Response() }
    if (url.pathname === '/fail') { this.failing = await req.text(); return new Response() }
    if (url.pathname === '/hold') { this.gate = await req.text(); this.held = false; this.open = false; return new Response() }
    if (url.pathname === '/held') return Response.json(!!this.held)
    if (url.pathname === '/release') { this.open = true; return new Response() }
    return Response.json((await this.store.get('thread')) ?? null)
  }
}`
// `/burst` sends a list of calls from inside one worker, so they truly overlap.
export const PROXY = `export default { async fetch(req, env) {
  const route = new URL(req.url).pathname.match(/\\/burst\\/(.+)$/)?.[1]
  if (route) return Response.json(await Promise.all((await req.json()).map(async (body) => {
    const r = await env.WHATSAPP.fetch('https://wa.internal/v1/' + route, { method: 'POST', body: JSON.stringify(body) })
    const text = await r.text()
    return { status: r.status, body: text ? JSON.parse(text) : null }
  })))
  if (!req.url.endsWith('/burst')) return env.WHATSAPP.fetch(req)
  const call = async (body) => {
    const r = await env.WHATSAPP.fetch('https://wa.internal/v1/apply', { method: 'POST', body: JSON.stringify(body) })
    return r.json()
  }
  return Response.json(await Promise.all((await req.json()).map(call)))
} }`
type Reply = { status: number; body: any }
type Port = { fetch(url: string, init?: RequestInit): Promise<Response> }
type Rooms = { idFromName(name: string): { toString(): string }; get(id: unknown): Port }

export async function world(
  t: TestContext,
  over: Record<string, string> = {},
  portal = PROXY,
  /** Further workers, and Service Bindings the WhatsApp worker holds to them. */
  more: { workers?: object[]; services?: Record<string, object> } = {},
) {
  const script = await bundle({ stdin: { contents: SEEDED, resolveDir: resolve('.'), loader: 'ts' } })
  const sent: { to: string; text: { body: string } }[] = []
  const gates: { match: string; arrived: () => void; open: Promise<void> }[] = []
  /** Graph sends to refuse, per number. Refused messages are not in `sent`. */
  const refusals = new Map<string, number[]>()
  const refused: string[] = []
  /** Answers model calls when a test sets it; otherwise the answer is empty. */
  let model: ((body: any) => unknown) | undefined
  /** Everything the workers print. */
  const logs: string[] = []
  const mf = new Miniflare({
    handleRuntimeStdio: (out: NodeJS.ReadableStream, err: NodeJS.ReadableStream) => {
      for (const stream of [out, err]) stream.on('data', (d: unknown) => logs.push(String(d)))
    },
    workers: [
      {
        name: 'wa',
        script,
        modules: true,
        compatibilityDate: '2025-12-01',
        durableObjects: { CHATS: { className: 'Seeded', useSQLite: true } },
        bindings: { ...settings, ...over },
        serviceBindings: (more.services ?? {}) as never,
        outboundService: async (req: { url: string; json(): Promise<unknown> }) => {
          const graph = req.url.startsWith('https://graph.facebook.com/')
          let status: number | undefined
          if (graph) {
            const message = (await req.json()) as (typeof sent)[number]
            status = refusals.get(message.to)?.shift()
            if (status) refused.push(message.to)
            else sent.push(message)
          }
          const at = gates.findIndex((g) => req.url.includes(g.match))
          if (at >= 0) {
            const [gate] = gates.splice(at, 1)
            gate.arrived()
            await gate.open
          }
          // An empty model answer: search and understanding fall back to their fixed copy.
          if (status) return Response.json({ error: { code: 1 } }, { status })
          if (!graph && model && req.url.includes('api.openai.com'))
            return Response.json(model(await req.json()) as object)
          return Response.json(
            graph ? { messages: [{ id: 'wamid.' + sent.length }] } : { status: 'completed', output: [] },
          )
        },
      },
      {
        name: 'portal',
        script: portal,
        modules: true,
        compatibilityDate: '2025-12-01',
        serviceBindings: { WHATSAPP: { name: 'wa', entrypoint: 'partnerRequests' } },
      },
      ...((more.workers ?? []) as never[]),
    ],
  })
  t.after(() => mf.dispose())
  const rooms = (await mf.getDurableObjectNamespace('CHATS', 'wa')) as unknown as Rooms
  const roomId = (number: string) => rooms.idFromName('11/22/' + number).toString()
  const room = (number: string) => rooms.get(rooms.idFromName('11/22/' + number))
  /** An object that is not a customer or partner thread, by its full name. */
  const named = (name: string) => rooms.get(rooms.idFromName(name))
  const raw = async (port: Port, key?: string) =>
    (await (await port.fetch('https://test.internal/raw' + (key ? '?key=' + key : ''))).json()) as any
  const writeRaw = async (port: Port, key: string, value: unknown) => {
    await port.fetch('https://test.internal/raw?key=' + key, {
      method: 'PUT',
      body: JSON.stringify(value),
    })
  }
  const put = async (number: string, thread: unknown) => {
    await room(number).fetch('https://test.internal/put', {
      method: 'POST',
      body: JSON.stringify(thread),
    })
  }
  const read = async (number: string) =>
    (await (await room(number).fetch('https://test.internal/get')).json()) as any
  const edit = async (number: string, change: (thread: any) => void) => {
    const thread = await read(number)
    change(thread)
    await put(number, thread)
  }
  const gate = (await mf.getWorker('portal')) as unknown as Port
  const call = async (route: string, body: unknown, method = 'POST'): Promise<Reply> => {
    const r = await gate.fetch('https://wa.internal/v1/' + route, {
      method,
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    })
    const text = await r.text()
    return { status: r.status, body: text ? JSON.parse(text) : null }
  }
  const internal = async (number: string, path: string, body?: string) =>
    (await room(number).fetch('https://test.internal/' + path, { method: 'POST', body })).text()

  /** Holds the next outbound request whose URL contains `match` until released. */
  const hold = (match: 'graph.facebook.com' | 'api.openai.com') => {
    let arrived!: () => void
    let release!: () => void
    const reached = new Promise<void>((r) => (arrived = r))
    gates.push({ match, arrived, open: new Promise<void>((r) => (release = r)) })
    return { reached: within(reached, match), release }
  }
  /** Holds the next internal call to `path` on this number's room until released. */
  const holdRoom = async (number: string, path: string) => {
    await internal(number, 'hold', path)
    return {
      reached: () => until(async () => (await internal(number, 'held')) === 'true', path),
      release: () => internal(number, 'release'),
    }
  }
  const wake = (number: string) => internal(number, 'wake')
  /** As holdRoom, on an object named in full. */
  const holdNamed = async (name: string, path: string) => {
    const door = (p: string, body?: string) =>
      named(name).fetch('https://test.internal/' + p, { method: 'POST', body })
    await door('hold', path)
    return {
      reached: () => until(async () => (await (await door('held')).text()) === 'true', path),
      release: () => door('release'),
    }
  }

  let messages = 0
  const clocks = new Map<string, number>()
  /**
   * A signed WhatsApp text, exactly as Meta delivers it. `when` is when Meta says it was sent. Left
   * out, it waits until a later second than the sender's last message, as typed messages are, and
   * never claims a time that has not come yet. `id` repeats one delivery.
   */
  const say = async (from: string, text: string, when?: number, id?: string, forwarded = false) => {
    const next = (Math.floor((clocks.get(from) ?? 0) / 1000) + 1) * 1000
    if (when === undefined && next > Date.now()) await sleep(next - Date.now())
    const at = when ?? Math.max(Date.now(), next)
    clocks.set(from, Math.max(clocks.get(from) ?? 0, at))
    const message = {
      from,
      id: id ?? 'in.' + ++messages,
      type: 'text',
      timestamp: String(Math.floor(at / 1000)),
      text: { body: text },
      ...(forwarded ? { context: { forwarded: true } } : {}),
    }
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '11',
          changes: [
            { field: 'messages', value: { metadata: { phone_number_id: '22' }, messages: [message] } },
          ],
        },
      ],
    })
    const r = await mf.dispatchFetch('https://pilot.example/webhook', {
      method: 'POST',
      body,
      headers: {
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', settings.META_APP_SECRET).update(body).digest('hex'),
      },
    })
    assert.equal(r.status, 200)
  }
  /** Waits until nothing is queued, in flight or due for this number. */
  const settle = async (number: string) => {
    await until(async () => {
      const s = await read(number)
      return !s?.pending.length && !s?.outgoing && !s?.collection?.notifyAt
    }, 'settle')
    await sleep(300)
  }
  const texts = (to: string) => sent.filter((m) => m.to === to && m.text).map((m) => m.text.body)
  return {
    mf,
    gate,
    sent,
    logs,
    texts,
    put,
    read,
    edit,
    call,
    roomId,
    hold,
    holdRoom,
    holdNamed,
    wake,
    say,
    settle,
    room,
    named,
    raw,
    writeRaw,
    refused,
    refuse: (to: string, ...status: number[]) => void refusals.set(to, status),
    answer: (fn: (body: any) => unknown) => void (model = fn),
  }
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 600; i++) {
    if (await check()) return
    await sleep(20)
  }
  throw new Error('Timed out: ' + what)
}
const within = (p: Promise<void>, what: string) => {
  let timer: NodeJS.Timeout
  return Promise.race([
    p,
    new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('Timed out: ' + what)), 9000))),
  ]).finally(() => clearTimeout(timer))
}
export type World = Awaited<ReturnType<typeof world>>

export const ticket = { [A]: hex('a'), [B]: hex('b'), [OUTSIDE]: hex('e') } as Record<string, string>
export const shop = { [A]: 'ورشة أ', [B]: 'ورشة ب', [OUTSIDE]: 'ورشة ج' } as Record<string, string>

/** One customer request with both partners invited. Returns the request's deadline. */
export async function seed(
  w: World,
  language = 'ar',
  partners = [A, B],
  customer = CUSTOMER,
  tickets = ticket,
) {
  const now = Date.now()
  const expires = now + 5 * hour
  const base = () => ({
    pending: [],
    seen: [],
    history: [],
    expires: now + 24 * hour,
    lastInbound: Math.floor(now / 1000),
  })
  for (const number of partners) {
    const earlier = customer === CUSTOMER ? [] : ((await w.read(number))?.profile?.invitations ?? [])
    await w.put(number, {
      ...base(),
      profile: {
        session: '',
        until: 0,
        number,
        active: {
          name: shop[number],
          city: 'الرياض',
          service: 'فني تكييف',
          key: hex('c'),
          expires,
        },
        invitations: [...earlier, { id: tickets[number], at: now - 60000, owner: w.roomId(customer) }],
      },
    })
  }
  await w.put(customer, {
    ...base(),
    recipient: customer,
    history: [{ role: 'user', content: 'ميزانيتي ٩٠٠ وحي الياسمين' }],
    collection: {
      summary: 'صيانة مكيف في الرياض',
      language,
      token: hex('d'),
      expires,
      contacts: ['966522222222'],
      offers: [],
      invites: partners.map((number) => ({
        id: tickets[number],
        provider: w.roomId(number),
        key: hex('c'),
        name: shop[number],
        state: 'accepted',
      })),
    },
  })
  return expires
}

export const partner = (whatsapp: string) => ({ businessId: 'biz_' + whatsapp.slice(-4), whatsapp })
export const list = async (w: World, number: string) => {
  const r = await w.call('list', { partner: partner(number) })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return waList.parse(r.body).requests
}
export const only = async (w: World, number: string) => {
  const requests = await list(w, number)
  assert.equal(requests.length, 1)
  return requests[0]
}
export const slot = { ar: '5 يناير 2027 الساعة 17:00', en: '5 January 2027 at 17:00' }
export const offer = (
  number: string,
  id: string,
  key: string,
  expires: number,
  over: Record<string, unknown> = {},
  command = 'send_offer',
) => ({
  partner: partner(number),
  id,
  key,
  command,
  consent: true,
  offer: { kind: 'total', price: 150, currency: 'SAR', slot, validUntil: expires + 1000, ...over },
})
export const applied = async (w: World, body: unknown) => {
  const r = await w.call('apply', body)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return waApplied.parse(r.body)
}
export const refused = async (w: World, body: unknown, status: number, error: string) => {
  const r = await w.call('apply', body)
  assert.deepEqual([r.status, r.body], [status, { error }])
}
export const offers = async (w: World, customer = CUSTOMER) =>
  (await w.read(customer)).collection.offers as any[]

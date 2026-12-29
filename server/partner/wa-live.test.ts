/**
 * TA-12 and TA-15: the portal server bound to the real WhatsApp worker, both inside workerd
 * (Miniflare). Customers and partners talk to that worker with signed webhooks and its own web
 * forms; the portal reaches it only through the `partnerRequests` Service Binding, and sign-in by
 * phone runs end to end: phone/start, the partner's message, phone/return. Only the transport is
 * simulated: Meta, the model and Resend are intercepted, every number and address is invented, and
 * a link's public host name is swapped for the local one.
 *
 * The WhatsApp worker is the tree's own once it is merged, and intelligence-engine at d0fd6f9
 * until then; the sign-in by code (TA-19, on the worker's TA-23 and TA-24) takes it at 29e4ed0.
 * Without them a suite is skipped, not passed. WhatsApp invitations are behind that worker's own
 * switch, which these tests open only where they test invitations.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, type BuildOptions } from 'esbuild'
import { Miniflare, Response as RuntimeResponse } from 'miniflare'
import { identityKey, IDENTITY_HEADER, type Session } from '../../shared/contracts/partner'
import { switchboardStandIn } from './switchboard-standin.testing'
import { keep, ORIGIN } from './testing'

const ENTRY = 'server/wa/partner-requests.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))

type Sources = { dir?: string; skip?: string }

/** The directory holding the WhatsApp worker's sources, or why there is none. */
function whatsappSources(commit: string, entry: string): Sources {
  if (existsSync(join(root, entry))) return { dir: root }
  const dir = mkdtempSync(join(tmpdir(), 'partner-wa-'))
  try {
    const tar = execFileSync('git', ['-C', root, 'archive', commit, 'server', 'shared'], {
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
    after(() => rmSync(dir, { recursive: true, force: true }))
    return { dir }
  } catch {
    rmSync(dir, { recursive: true, force: true })
    return { skip: `needs ${entry}: run "git fetch origin intelligence-engine" for ${commit}` }
  }
}

const sources = whatsappSources('d0fd6f9', ENTRY)
const withCodes = whatsappSources('29e4ed0', 'server/wa/partner-otp.ts')

const CUSTOMER = '966511111111'
const OTHER_CUSTOMER = '966511111112'
const PARTNER_A = '966500000001'
const PARTNER_B = '966500000002'
const HOUR = 3_600_000
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'

const whatsapp = {
  WABA_ID: '11',
  PHONE_ID: '22',
  META_APP_SECRET: 'fixture-sign',
  WA_VERIFY_TOKEN: 'fixture-verify',
  WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai',
  OPENAI_MODEL: 'test',
  GRAPH_VERSION: 'v24.0',
  PILOT: 'on',
  PILOT_SENDERS: [CUSTOMER, OTHER_CUSTOMER, PARTNER_A, PARTNER_B].join(','),
  REPLY_MODE: 'assistant',
  PARTNER_NETWORK: 'on',
  PARTNER_WHATSAPP_OUTREACH: 'on',
  TASKS_ORIGIN: 'https://pilot.example',
}

/** The real worker, plus a test-only door that reads and writes an object's saved record. */
const ROOM = `
import worker, { PilotChat, partnerRequests } from './server/wa/worker'
export default worker
export { partnerRequests }
export class Room extends PilotChat {
  constructor(state, env) { super(state, env); this.saved = state.storage }
  async fetch(req) {
    const url = new URL(req.url)
    if (url.hostname !== 'test.internal') return super.fetch(req)
    const name = url.pathname.slice(1)
    if (req.method === 'PUT') await this.saved.put(name, await req.json())
    return Response.json((await this.saved.get(name)) ?? null)
  }
}`

/** Sits on the binding, so a test can lose an answer after WhatsApp has already acted on it. */
const LINK = `
let lose = 0
let applies = 0
export default { async fetch(req, env) {
  const url = new URL(req.url)
  if (url.hostname === 'test.internal') {
    if (url.pathname === '/lose') lose = 1
    return Response.json({ applies })
  }
  const answer = await env.WHATSAPP.fetch(req)
  if (url.pathname !== '/v1/apply') return answer
  applies++
  if (!lose) return answer
  lose--
  await answer.arrayBuffer()
  return new Response(null, { status: 503 })
} }`

const bundle = async (options: BuildOptions) =>
  (
    await build({
      bundle: true,
      write: false,
      format: 'esm',
      target: 'es2022',
      nodePaths: [resolve(root, 'node_modules')],
      ...options,
    })
  ).outputFiles![0].text

const scripts = new Map<string, Promise<{ wa: string; portal: string }>>()
function built(dir: string) {
  let made = scripts.get(dir)
  if (!made)
    scripts.set(
      dir,
      (made = (async () => ({
        wa: await bundle({ stdin: { contents: ROOM, resolveDir: dir, loader: 'ts' } }),
        portal: await bundle({
          entryPoints: [fileURLToPath(new URL('./wa-live.testing.ts', import.meta.url))],
        }),
      }))()),
    )
  return made
}

type Port = { fetch(url: string, init?: RequestInit): Promise<Response> }
type Rooms = { idFromName(name: string): unknown; get(id: unknown): Port }

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return
    await sleep(20)
  }
  throw new Error('Timed out: ' + what)
}

type Switchboard = ReturnType<typeof switchboardStandIn>

type Message = {
  to: string
  text?: { body: string }
  template?: { components: { parameters: { text: string }[] }[] }
}

async function world(
  t: TestContext,
  over: Record<string, string> = {},
  board?: Switchboard,
  codes = false,
) {
  const script = await built((codes ? withCodes : sources).dir!)
  const sent: Message[] = []
  const failing = new Set<string>()
  const mailed: { to: string[]; text: string }[] = []
  const mf = new Miniflare({
    workers: [
      {
        name: 'wa',
        script: script.wa,
        modules: true,
        compatibilityDate: '2025-12-01',
        durableObjects: { CHATS: { className: 'Room', useSQLite: true } },
        bindings: { ...whatsapp, ...over },
        outboundService: async (req: { url: string; json(): Promise<unknown> }) => {
          if (!req.url.startsWith('https://graph.facebook.com/'))
            return Response.json({ status: 'completed', output: [] })
          const message = (await req.json()) as Message
          if (failing.has(message.to)) return new Response('{}', { status: 500 })
          sent.push(message)
          return Response.json({ messages: [{ id: 'wamid.' + sent.length }] })
        },
      },
      {
        name: 'link',
        script: LINK,
        modules: true,
        compatibilityDate: '2025-12-01',
        serviceBindings: { WHATSAPP: { name: 'wa', entrypoint: 'partnerRequests' } },
      },
      {
        name: 'portal',
        script: script.portal,
        modules: true,
        compatibilityDate: '2025-12-01',
        durableObjects: { PORTAL: { className: 'LivePortal', useSQLite: true } },
        ...(codes && { bindings: { PHONE_CODES: 'on' } }),
        serviceBindings: {
          WHATSAPP: 'link',
          ...(board && {
            async SWITCHBOARD(request: { url: string; text(): Promise<string> }) {
              const answer = await board.handle(
                new Request(request.url, { method: 'POST', body: await request.text() }),
              )
              return new RuntimeResponse(await answer.text(), { status: answer.status })
            },
          }),
        },
        outboundService: async (req: { url: string; json(): Promise<unknown> }) => {
          assert.equal(req.url, 'https://api.resend.com/emails')
          mailed.push((await req.json()) as (typeof mailed)[number])
          return Response.json({ id: 'mail.' + mailed.length })
        },
      },
    ],
  })
  t.after(() => mf.dispose())

  const rooms = (await mf.getDurableObjectNamespace('CHATS', 'wa')) as unknown as Rooms
  const record = async (number: string) => {
    const room = rooms.get(rooms.idFromName(`11/22/${number}`))
    return (await (await room.fetch('https://test.internal/thread')).json()) as any
  }
  const link = (await mf.getWorker('link')) as unknown as Port
  const applies = async () =>
    ((await (await link.fetch('https://test.internal/count')).json()) as { applies: number }).applies
  const loseNextApply = async () => void (await link.fetch('https://test.internal/lose'))

  const texts = (to: string) => sent.flatMap((m) => (m.to === to && m.text ? [m.text.body] : []))
  /** The sign-in codes sent to this number, oldest first. */
  const codesTo = (to: string) =>
    sent.flatMap((m) => (m.to === to && m.template ? [m.template.components[0].parameters[0].text] : []))
  /** Waits until nothing is queued, being sent or due for this number. */
  const settle = async (number: string) => {
    await until(async () => {
      const s = await record(number)
      return !s?.pending.length && !s?.outgoing && !s?.collection?.notifyAt
    }, `settle ${number}`)
  }

  let messages = 0
  /** A signed WhatsApp text, as Meta delivers it. Returns the replies to its sender. */
  async function say(from: string, text: string) {
    const before = texts(from).length
    const message = {
      from,
      id: 'in.' + ++messages,
      type: 'text',
      timestamp: String(Math.floor(Date.now() / 1000)),
      text: { body: text },
    }
    const value = { metadata: { phone_number_id: '22' }, messages: [message] }
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '11', changes: [{ field: 'messages', value }] }],
    })
    const signature = createHmac('sha256', whatsapp.META_APP_SECRET).update(body).digest('hex')
    const res = await mf.dispatchFetch('https://pilot.example/webhook', {
      method: 'POST',
      body,
      headers: { 'x-hub-signature-256': 'sha256=' + signature },
    })
    assert.equal(res.status, 200)
    await until(() => texts(from).length > before, `reply to "${text}"`)
    await settle(from)
    return texts(from).slice(before).join('\n')
  }
  const form = (url: string, fields: Record<string, string>, origin = 'https://pilot.example') =>
    mf.dispatchFetch(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const urlIn = (text: string) => text.match(/https:\/\/[^\s"]+/)![0]

  /** The partner page on the website: the form, a message from the number, then activation. */
  async function join(number: string, name: string) {
    const fields = { name, city: 'الرياض', service: 'فني تكييف' }
    const page = await form(
      'https://pilot.example/partners/access',
      { ...fields, mode: 'join', save: 'yes', email: `p${number}@demo.example`, phone: number },
      'https://tawallaha.com',
    )
    assert.equal(page.status, 200)
    const code = (await page.text()).match(/([a-f0-9]{32})"/)![1]
    const url = urlIn(await say(number, 'تسجيل شريك ' + code))
    const activate = { ...fields, action: 'activate', agree: 'yes', contact: 'yes' }
    assert.equal((await form(url, activate)).status, 201)
  }

  /** A customer asks, sees who matches and approves. `choice` is what they answer. */
  async function request(customer: string, choice = 'أرسل لهم') {
    await say(customer, 'اجمع لي عروض لصيانة مكيف بالرياض قبل المغرب، ميزانيتي ٥٠٠ ريال سعودي')
    await say(customer, choice)
  }

  const portal = (await mf.getWorker('portal')) as unknown as Port

  /** One browser on the portal. */
  function browser(store?: string) {
    const self = {
      cookie: '',
      flow: '',
      identity: null as string | null,
      jar: () => [self.cookie, self.flow].filter(Boolean).join('; '),
      async call(path: string, body?: unknown, key?: string) {
        const headers: Record<string, string> = {}
        if (self.jar()) headers.Cookie = self.jar()
        if (store) headers['X-Test-Store'] = store
        if (self.identity) headers[IDENTITY_HEADER] = self.identity
        if (key) headers['Idempotency-Key'] = key
        if (body !== undefined)
          Object.assign(headers, { Origin: ORIGIN, 'Content-Type': 'application/json' })
        const res = await portal.fetch(`${ORIGIN}/partner/v1${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        const set = res.headers.get('Set-Cookie')
        if (set) keep(self, set)
        const answer = await res.text()
        return { status: res.status, body: (answer ? JSON.parse(answer) : undefined) as any }
      },
      async whoAmI() {
        self.identity = null
        const session = (await self.call('/session')).body as Session | null
        self.identity = identityKey(session)
        return session
      },
      /** The single request this partner has. */
      async only() {
        const res = await self.call(LIST)
        assert.equal(res.status, 200, JSON.stringify(res.body))
        assert.equal(res.body.items.length, 1)
        return res.body.items[0]
      },
      async ids() {
        const res = await self.call(LIST)
        assert.equal(res.status, 200, JSON.stringify(res.body))
        return res.body.items.map((r: { id: string }) => r.id) as string[]
      },
      async emailCode(email: string) {
        const before = mailed.length
        const started = await self.call('/auth/email/start', { email })
        assert.equal(started.status, 200, JSON.stringify(started.body))
        assert.deepEqual([mailed.length, mailed.at(-1)!.to], [before + 1, [email]])
        const code = mailed.at(-1)!.text.match(/^\d{6}$/m)![0]
        return { challengeId: started.body.challengeId as string, code }
      },
      async byEmail(email: string) {
        const { challengeId, code } = await self.emailCode(email)
        const res = await self.call('/auth/email/verify', { challengeId, code })
        return { ...res, challengeId }
      },
    }
    return self
  }

  /** The phone tab's button; returns the ready message behind the WhatsApp link. */
  async function startPhone(tab: ReturnType<typeof browser>, number: string) {
    const res = await tab.call('/phone/start', { phone: number })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return new URL(res.body.link).searchParams.get('text')!
  }

  /** The owner of `number` sends it; returns the path of the link that comes back, if any. */
  async function sendFrom(number: string, message: string) {
    const reply = await say(number, message)
    return reply.match(/https:\/\/tawallaha\.com(\/partner\/v1\/phone\/return\?proof=[a-f0-9]{64})/)?.[1]
  }

  /** Opens that link in a browser. Only the public host name is swapped for the local one. */
  async function visit(tab: ReturnType<typeof browser> | null, path: string, store?: string) {
    const res = await portal.fetch(ORIGIN + path, {
      redirect: 'manual',
      headers: {
        ...(tab?.jar() ? { Cookie: tab.jar() } : {}),
        ...(store ? { 'X-Test-Store': store } : {}),
      },
    })
    const set = res.headers.get('Set-Cookie')
    if (set && tab) keep(tab, set)
    return { status: res.status, to: res.headers.get('Location'), signed: !!set }
  }

  /** A whole sign-in by phone. */
  async function byPhone(number: string, store?: string) {
    const tab = browser(store)
    const path = await sendFrom(number, await startPhone(tab, number))
    const back = await visit(tab, path!, store)
    assert.deepEqual([back.status, back.to], [303, '/partners/portal/'])
    await tab.whoAmI()
    return tab
  }

  /** Ages every unclaimed proof on the WhatsApp side past its five minutes. */
  async function expireProofs() {
    const book = rooms.get(rooms.idFromName('access/11/22'))
    const state = (await (await book.fetch('https://test.internal/access')).json()) as any
    for (const proof of Object.values<{ expires: number }>(state.proofs)) proof.expires = Date.now() - 1
    await book.fetch('https://test.internal/access', { method: 'PUT', body: JSON.stringify(state) })
  }

  /** What the customer's own record holds. */
  const offers = async (customer = CUSTOMER) =>
    ((await record(customer)).collection?.offers ?? []) as any[]
  /** Messages to the customer naming this price, once nothing more is due. */
  const alerts = async (price: number, customer = CUSTOMER) => {
    await settle(customer)
    await sleep(2000)
    await settle(customer)
    return texts(customer).filter((body) => body.includes(`${price} SAR`)).length
  }

  return {
    mf,
    link,
    sent,
    texts,
    codesTo,
    failing,
    rooms,
    mailed,
    say,
    form,
    urlIn,
    join,
    request,
    browser,
    byPhone,
    startPhone,
    sendFrom,
    visit,
    expireProofs,
    record,
    offers,
    alerts,
    applies,
    loseNextApply,
  }
}

const offer = (view: { respondBy: string }, price = 200, type = 'send_offer') => ({
  type,
  offer: {
    form: 'quick',
    kind: 'total',
    price,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
    durationMinutes: 120,
    terms: '',
    warranty: '',
    validUntil: new Date(Date.parse(view.respondBy) + HOUR).toISOString(),
    note: '',
    attachments: [],
  },
})

describe('TA-12: the portal on the real WhatsApp record', { skip: sources.skip }, () => {
  test('a WhatsApp invitation is answered in the portal and reaches the customer once', async (t) => {
    const w = await world(t)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.request(CUSTOMER)
    assert.equal(w.texts(PARTNER_A).filter((body) => body.includes('/bid/')).length, 1)

    const tab = await w.byPhone(PARTNER_A)
    const view = await tab.only()
    assert.equal(view.state, 'new')
    const shown = JSON.stringify((await tab.call(`/requests/${view.id}`)).body)
    for (const secret of [CUSTOMER, '٥٠٠', '500 ']) assert.ok(!shown.includes(secret), secret)
    // Opening the request writes nothing on WhatsApp.
    assert.equal(
      (await tab.call(`/requests/${view.id}/commands`, { type: 'view' }, 'k-view')).status,
      200,
    )

    const command = offer(view)
    const path = `/requests/${view.id}/commands`
    const twice = await Promise.all([
      tab.call(path, command, 'k-offer'),
      tab.call(path, command, 'k-offer'),
    ])
    assert.ok(
      twice.some((r) => r.status === 200),
      JSON.stringify(twice.map((r) => r.body)),
    )
    for (const r of twice) assert.ok(r.status === 200 || r.body.error === 'in_progress', r.body.error)
    const again = await tab.call(path, command, 'k-offer')
    assert.deepEqual([again.status, again.body.state], [200, 'offered'])
    const second = await tab.call(path, offer(view, 180), 'k-second')
    assert.equal(second.status, 409)

    const held = await w.offers()
    assert.deepEqual(
      held.map((o) => [o.price, o.name, o.portalKey]),
      [[200, 'ورشة الأفق', 'k-offer']],
    )
    assert.equal(await w.alerts(200), 1)
    assert.match(await w.say(CUSTOMER, 'عروضي'), /ورشة الأفق[\s\S]*200 SAR/)
    assert.equal((await w.offers()).length, 1)
  })

  test('an answer lost after WhatsApp wrote it is resent under the same key, not doubled', async (t) => {
    const w = await world(t)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.request(CUSTOMER)
    const tab = await w.byPhone(PARTNER_A)
    const view = await tab.only()
    const command = offer(view)
    const path = `/requests/${view.id}/commands`

    await w.loseNextApply()
    const lost = await tab.call(path, command, 'k-lost')
    assert.deepEqual([lost.status, lost.body], [503, { error: 'unavailable' }])
    assert.equal((await w.offers()).length, 1)

    const resent = await tab.call(path, command, 'k-lost')
    assert.deepEqual([resent.status, resent.body.state], [200, 'offered'])
    assert.equal(await w.applies(), 2)
    assert.equal((await w.offers()).length, 1)
    assert.equal(await w.alerts(200), 1)
  })

  test('a discount the customer asks for is answered by one revision of the same offer', async (t) => {
    const w = await world(t)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.request(CUSTOMER)
    const tab = await w.byPhone(PARTNER_A)
    const view = await tab.only()
    const path = `/requests/${view.id}/commands`
    assert.equal((await tab.call(path, offer(view), 'k-offer')).status, 200)
    assert.equal(await w.alerts(200), 1)
    await w.say(CUSTOMER, 'اطلب تخفيض ١')

    const asked = await tab.only()
    assert.equal(asked.state, 'negotiating')
    const command = offer(asked, 170, 'revise_offer')
    const revised = await tab.call(path, command, 'k-revise')
    assert.equal(revised.status, 200, JSON.stringify(revised.body))
    assert.equal((await tab.call(path, command, 'k-revise')).status, 200)
    assert.deepEqual(
      (await w.offers()).map((o) => [o.price, o.previousPrice]),
      [[170, 200]],
    )
    assert.equal(await w.alerts(170), 1)
  })

  test('a partner who was not invited sees and writes nothing, even with a reused key', async (t) => {
    const w = await world(t)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.join(PARTNER_B, 'ورشة النخيل')
    await w.request(CUSTOMER, 'أرسل للأول فقط')
    const a = await w.byPhone(PARTNER_A)
    const b = await w.byPhone(PARTNER_B)

    const view = await a.only()
    assert.deepEqual(await b.ids(), [])
    assert.equal((await b.call(`/requests/${view.id}`)).status, 404)
    const path = `/requests/${view.id}/commands`
    assert.equal((await b.call(path, offer(view), 'k-shared')).status, 404)
    assert.equal(await w.applies(), 0)
    assert.equal((await a.call(path, offer(view), 'k-shared')).status, 200)
    assert.equal((await b.call(path, offer(view), 'k-shared')).status, 404)
    assert.deepEqual(
      (await w.offers()).map((o) => o.name),
      ['ورشة الأفق'],
    )

    // The same browser after another account signed in: what was drawn for A writes nothing.
    a.cookie = b.cookie
    const switched = await a.call(path, offer(view, 90), 'k-switched')
    assert.deepEqual([switched.status, switched.body], [409, { error: 'account_changed' }])
    assert.equal((await w.offers()).length, 1)
  })

  test('two invited partners each see their own offer and never the rival’s', async (t) => {
    const w = await world(t)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.join(PARTNER_B, 'ورشة النخيل')
    await w.request(CUSTOMER)
    const a = await w.byPhone(PARTNER_A)
    const b = await w.byPhone(PARTNER_B)
    const mine = await a.only()
    const theirs = await b.only()
    assert.notEqual(mine.id, theirs.id)
    assert.equal((await a.call(`/requests/${theirs.id}`)).status, 404)

    assert.equal((await a.call(`/requests/${mine.id}/commands`, offer(mine, 211), 'k-1')).status, 200)
    assert.equal(
      (await b.call(`/requests/${theirs.id}/commands`, offer(theirs, 187), 'k-1')).status,
      200,
    )
    // Inspect the price fields, not random digits inside a UUID or a timestamp.
    for (const [viewer, request, expected, other, rival, phone] of [
      [a, mine, 211, theirs, 'ورشة النخيل', PARTNER_B],
      [b, theirs, 187, mine, 'ورشة الأفق', PARTNER_A],
    ] as const) {
      const list = (await viewer.call(LIST)).body
      const detail = (await viewer.call(`/requests/${request.id}`)).body
      assert.deepEqual(list.items.map((row: { id: string }) => row.id), [request.id])
      for (const view of [list.items[0], detail]) {
        assert.equal(view.id, request.id)
        assert.deepEqual(view.offers.map((o: { price: number }) => o.price), [expected])
      }
      const visible = JSON.stringify([list, detail])
      for (const secret of [rival, phone, other.id]) assert.ok(!visible.includes(secret), secret)
      assert.doesNotMatch(visible, expected === 211 ? /"price":187\b/ : /"price":211\b/)
    }
    assert.deepEqual((await w.offers()).map((o) => o.price).sort(), [187, 211])
  })

  test('while the registry is closed a proven address registers nobody', async (t) => {
    const w = await world(t)
    const tab = w.browser()
    const proven = await tab.byEmail('new@demo.example')
    assert.deepEqual(proven.body, { outcome: 'no_partner' })
    const details = registration(proven.challengeId)
    const res = await tab.call('/auth/email/register', details, 'k-new')
    assert.deepEqual([res.status, res.body], [503, { error: 'unavailable' }])
    assert.equal(await tab.whoAmI(), null)
  })

  test('an email registration is kept by the original registry and signs in to the same account', async (t) => {
    const w = await world(t, { PARTNER_REGISTRATION: 'on' })
    const email = 'new@demo.example'
    const tab = w.browser()
    const proven = await tab.byEmail(email)
    assert.deepEqual(proven.body, { outcome: 'no_partner' })
    const made = await tab.call('/auth/email/register', registration(proven.challengeId), 'k-new')
    assert.equal(made.status, 200, JSON.stringify(made.body))
    await tab.whoAmI()
    const shown = (await tab.call('/workspace')).body
    assert.deepEqual([shown.loginEmail, shown.business.contacts.whatsapp], [email, ''])
    assert.deepEqual(await tab.ids(), [])

    // A portal with nothing stored asks the registry and opens that account, not a second one.
    const fresh = w.browser('fresh')
    assert.deepEqual((await fresh.byEmail(email)).body, { outcome: 'signed_in' })
    assert.equal((await fresh.whoAmI())!.businessId, made.body.businessId)

    // What the record cannot do yet: invite a partner that has no number.
    await w.request(CUSTOMER)
    assert.match(w.texts(CUSTOMER).at(-2)!, /ما لقيت/)
    assert.deepEqual(await tab.ids(), [])
  })

  test('TA-13: the id the real registry gave is what links a request, with no number', async (t) => {
    const board = switchboardStandIn()
    const w = await world(t, { PARTNER_REGISTRATION: 'on' }, board)
    const email = 'new@demo.example'
    const tab = w.browser()
    const proven = await tab.byEmail(email)
    assert.equal(
      (await tab.call('/auth/email/register', registration(proven.challengeId), 'k-new')).status,
      200,
    )
    await tab.whoAmI()
    assert.equal((await tab.call('/workspace')).body.directRequests, true)
    const asked = await w.link.fetch('https://wa.internal/v1/partner/find', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
    const { id: partnerId } = ((await asked.json()) as { partner: { id: string } }).partner

    const id = board.link(partnerId)
    assert.deepEqual(await tab.ids(), [id])
    for (const body of board.asked) assert.deepEqual(JSON.parse(body).partner, { partnerId })
    const view = (await tab.call(`/requests/${id}`)).body
    const command = offer(view)
    const path = `/requests/${id}/commands`
    assert.equal((await tab.call(path, command, 'k-1')).status, 200)
    assert.equal((await tab.call(path, command, 'k-1')).status, 200)
    assert.equal(board.writes, 1)

    // A WhatsApp partner on the same portal still goes to WhatsApp, never to the switchboard.
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.request(CUSTOMER)
    const phone = await w.byPhone(PARTNER_A)
    const before = board.asked.length
    assert.equal((await phone.only()).state, 'new')
    assert.equal(board.asked.length, before)
    assert.equal((await phone.call(`/requests/${id}`)).status, 404)
  })

  test('an email typed into a WhatsApp account reserves nothing and is merged with nothing', async (t) => {
    const w = await world(t, { PARTNER_REGISTRATION: 'on' })
    const email = 'typed@demo.example'
    // The partner web page on the site: an email and a number, then one message from that number.
    const page = await w.form(
      'https://pilot.example/partners/access',
      {
        mode: 'join',
        save: 'yes',
        email,
        phone: PARTNER_A,
        name: 'ورشة الأفق',
        city: 'الرياض',
        service: 'فني تكييف',
      },
      'https://tawallaha.com',
    )
    assert.equal(page.status, 200)
    const code = (await page.text()).match(/([a-f0-9]{32})"/)![1]
    const url = w.urlIn(await w.say(PARTNER_A, 'تسجيل شريك ' + code))
    const fields = { action: 'activate', agree: 'yes', name: 'ورشة الأفق', city: 'الرياض' }
    assert.equal((await w.form(url, { ...fields, service: 'فني تكييف' })).status, 201)

    // Whoever proves the address registers their own account, apart from the one that typed it.
    const tab = w.browser()
    const proven = await tab.byEmail(email)
    assert.deepEqual(proven.body, { outcome: 'no_partner' })
    const made = await tab.call('/auth/email/register', registration(proven.challengeId), 'k-own')
    assert.equal(made.status, 200, JSON.stringify(made.body))

    const phone = await w.byPhone(PARTNER_A)
    const theirs = (await phone.call('/workspace')).body
    assert.notEqual(theirs.business.id, made.body.businessId)
    assert.equal(theirs.loginEmail, null)
    // The number's owner cannot take the address afterwards: two records, never one by accident.
    w.mailed.length = 0
    const linked = await phone.call('/auth/email/link', { email })
    const refused = await phone.call('/auth/email/link/verify', {
      challengeId: linked.body.challengeId,
      code: w.mailed.at(-1)!.text.match(/^\d{6}$/m)![0],
    })
    assert.deepEqual([refused.status, refused.body], [409, { error: 'email_taken' }])
  })

  test('an address registered by email cannot be linked onto a WhatsApp account', async (t) => {
    const w = await world(t, { PARTNER_REGISTRATION: 'on' })
    const email = 'new@demo.example'
    const tab = w.browser()
    const proven = await tab.byEmail(email)
    assert.equal(
      (await tab.call('/auth/email/register', registration(proven.challengeId), 'k-new')).status,
      200,
    )
    await w.join(PARTNER_A, 'ورشة الأفق')
    // A new portal store holds no link for the address, so only the registry can know it.
    const phone = await w.byPhone(PARTNER_A, 'fresh')
    const linked = await phone.call('/auth/email/link', { email })
    const res = await phone.call('/auth/email/link/verify', {
      challengeId: linked.body.challengeId,
      code: w.mailed.at(-1)!.text.match(/^\d{6}$/m)![0],
    })
    assert.deepEqual([res.status, res.body], [409, { error: 'email_taken' }])
  })
})

describe('TA-15: sign-in by phone across both branches', { skip: sources.skip }, () => {
  const closed = { PARTNER_WHATSAPP_OUTREACH: 'off', PARTNER_REGISTRATION: 'on' }
  const HOME = '/partners/portal/'
  const to = (reason: string) => `${HOME}#/login?phone=${reason}`

  test('with invitations closed a partner signs in, gets none, and nothing is merged', async (t) => {
    const w = await world(t, closed)
    await w.join(PARTNER_A, 'ورشة الأفق')
    // The same address the WhatsApp account typed, proven here by email: its own account.
    const email = `p${PARTNER_A}@demo.example`
    const mail = w.browser()
    const proven = await mail.byEmail(email)
    const made = await mail.call('/auth/email/register', registration(proven.challengeId), 'k')
    assert.equal(made.status, 200, JSON.stringify(made.body))

    const tab = await w.byPhone(PARTNER_A)
    const shown = (await tab.call('/workspace')).body
    assert.deepEqual(
      [shown.business.name, shown.business.contacts.whatsapp, shown.loginEmail],
      ['ورشة الأفق', PARTNER_A, null],
    )
    assert.equal(shown.business.receiving, false)
    assert.notEqual(shown.business.id, made.body.businessId)

    await w.request(CUSTOMER)
    assert.deepEqual(await tab.ids(), [])
    assert.equal(w.texts(PARTNER_A).filter((body) => body.includes('/bid/')).length, 0)
  })

  test('the link opens once, only in the browser that asked, and not after it expires', async (t) => {
    const w = await world(t, closed)
    await w.join(PARTNER_A, 'ورشة الأفق')
    await w.join(PARTNER_B, 'ورشة النخيل')
    const mine = w.browser()
    const message = await w.startPhone(mine, PARTNER_A)
    // Sent from another number, the message proves nothing and stays usable.
    assert.equal(await w.sendFrom(PARTNER_B, message), undefined)
    const path = (await w.sendFrom(PARTNER_A, message))!

    const other = w.browser()
    await w.startPhone(other, PARTNER_B)
    for (const stranger of [null, w.browser(), other]) {
      const res = await w.visit(stranger, path)
      assert.deepEqual([res.to, res.signed], [to('other_browser'), false])
    }
    const first = await w.visit(mine, path)
    assert.deepEqual([first.to, first.signed], [HOME, true])
    const again = await w.visit(mine, path)
    assert.deepEqual([again.to, again.signed], [to('proof_expired'), false])
    // The same message a second time brings no new link.
    assert.equal(await w.sendFrom(PARTNER_A, message), undefined)

    const late = (await w.sendFrom(PARTNER_A, await w.startPhone(mine, PARTNER_A)))!
    await w.expireProofs()
    assert.equal((await w.visit(mine, late)).to, to('proof_expired'))
  })

  test('a number with no saved account is told so and nothing is made', async (t) => {
    const w = await world(t, closed)
    await w.say(PARTNER_A, 'سجلني كمزود')
    const tab = w.browser()
    const path = (await w.sendFrom(PARTNER_A, await w.startPhone(tab, PARTNER_A)))!
    const res = await w.visit(tab, path)
    assert.deepEqual([res.to, res.signed], [to('no_partner'), false])
    assert.equal(await tab.whoAmI(), null)
  })
})

function registration(challengeId: string) {
  return {
    type: 'company',
    name: 'ورشة البريد',
    city: 'الرياض',
    service: 'فني تكييف',
    consent: true,
    challengeId,
  }
}

describe('TA-19: sign-in by code on the real WhatsApp worker', { skip: withCodes.skip }, () => {
  const on = {
    PARTNER_WHATSAPP_OUTREACH: 'off',
    PARTNER_OTP: 'on',
    PARTNER_OTP_TEMPLATE: 'tawallaha_login_code',
    PARTNER_OTP_SENDER_ID: '22',
  }
  const business = {
    type: 'company',
    name: 'ورشة الرمز',
    city: 'الرياض',
    service: 'فني تكييف',
    consent: true,
  }
  type World = Awaited<ReturnType<typeof world>>
  type Tab = ReturnType<World['browser']>
  const ask = (tab: Tab, phone: string) => tab.call('/phone/code', { phone, consent: true })
  const enter = (tab: Tab, challengeId: string, code: string, register?: object) =>
    tab.call('/phone/code/verify', { challengeId, code, ...(register && { register }) })
  /** The account a verify named is the one its own cookie signs in. */
  async function signsIn(tab: Tab, answer: { body: any }) {
    const session = (await tab.whoAmI())!
    assert.deepEqual(answer.body.account, {
      businessId: session.businessId,
      employeeId: session.employeeId,
    })
    return session
  }

  test('the number it sends from is accepted, and a new one registers and signs in', async (t) => {
    const w = await world(t, on, undefined, true)
    const tab = w.browser()
    const asked = await ask(tab, PARTNER_A)
    assert.equal(asked.status, 200, JSON.stringify(asked.body))
    assert.equal(asked.body.from, '966530999475')
    assert.deepEqual([w.codesTo(PARTNER_A).length, w.sent.length], [1, 1])
    assert.ok(!JSON.stringify(asked.body).includes(w.codesTo(PARTNER_A)[0]))
    const done = await enter(tab, asked.body.challengeId, w.codesTo(PARTNER_A)[0], business)
    assert.deepEqual([done.status, done.body.existing], [200, false], JSON.stringify(done.body))
    await signsIn(tab, done)
    assert.equal((await tab.call('/workspace')).body.business.contacts.whatsapp, PARTNER_A)
  })

  test('one code verified twice at once opens one account, and is dead after', async (t) => {
    const w = await world(t, on, undefined, true)
    const tab = w.browser()
    const { challengeId } = (await ask(tab, PARTNER_A)).body
    const code = w.codesTo(PARTNER_A)[0]
    const both = await Promise.all([
      enter(tab, challengeId, code, business),
      enter(tab, challengeId, code, business),
    ])
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 410], JSON.stringify(both))
    await signsIn(
      tab,
      both.find((r) => r.status === 200)!,
    )
    assert.equal((await enter(tab, challengeId, code)).body.error, 'code_expired')
  })

  test('one browser holds one code: a later number’s replaces it, and accounts stay apart', async (t) => {
    const w = await world(t, on, undefined, true)
    const tab = w.browser()
    const first = (await ask(tab, PARTNER_A)).body.challengeId
    const second = (await ask(tab, PARTNER_B)).body.challengeId
    const [late, now] = await Promise.all([
      enter(tab, first, w.codesTo(PARTNER_A)[0], business),
      enter(tab, second, w.codesTo(PARTNER_B)[0], { ...business, name: 'ورشة ثانية' }),
    ])
    assert.deepEqual([late.status, late.body.error], [410, 'code_expired'])
    assert.equal(now.status, 200, JSON.stringify(now.body))
    await signsIn(tab, now)
    assert.equal((await tab.call('/workspace')).body.business.contacts.whatsapp, PARTNER_B)
  })

  test('closed, from another sender, or unconfirmed: nothing is called sent', async (t) => {
    for (const over of [{}, { ...on, PARTNER_OTP_SENDER_ID: '23' }]) {
      const w = await world(t, over, undefined, true)
      const refused = await ask(w.browser(), PARTNER_A)
      assert.deepEqual([refused.status, refused.body], [503, { error: 'code_disabled' }])
      assert.equal(w.sent.length, 0)
    }
    const w = await world(t, on, undefined, true)
    w.failing.add(PARTNER_A)
    const answer = await ask(w.browser(), PARTNER_A)
    assert.deepEqual([answer.status, answer.body], [503, { error: 'send_unconfirmed' }])
  })
})

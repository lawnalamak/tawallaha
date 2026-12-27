/**
 * TA-12: the portal server bound to the real WhatsApp worker, both inside workerd (Miniflare).
 * Customers and partners talk to that worker with signed webhooks and its own web forms; the
 * portal reaches it only through the `partnerRequests` Service Binding. Meta, the model and Resend
 * are intercepted, and every number and address is invented. The one step simulated by hand is the
 * host telling the portal that WhatsApp has proven a number: no code does that yet.
 *
 * The WhatsApp worker is the tree's own once it is merged, and intelligence-engine at 920d892
 * until then. Without either the suite is skipped, not passed.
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

const COMMIT = '920d892'
const ENTRY = 'server/wa/partner-requests.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))

/** The directory holding the WhatsApp worker's sources, or why there is none. */
function whatsappSources(): { dir?: string; skip?: string } {
  if (existsSync(join(root, ENTRY))) return { dir: root }
  const dir = mkdtempSync(join(tmpdir(), 'partner-wa-'))
  try {
    const tar = execFileSync('git', ['-C', root, 'archive', COMMIT, 'server', 'shared'], {
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
    return { dir }
  } catch {
    rmSync(dir, { recursive: true, force: true })
    return { skip: `needs ${ENTRY}: run "git fetch origin intelligence-engine" for ${COMMIT}` }
  }
}

const sources = whatsappSources()
if (sources.dir && sources.dir !== root)
  after(() => rmSync(sources.dir!, { recursive: true, force: true }))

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
  TASKS_ORIGIN: 'https://pilot.example',
}

/** The real worker, plus a test-only door that reads a conversation's saved record. */
const ROOM = `
import worker, { PilotChat, partnerRequests } from './server/wa/worker'
export default worker
export { partnerRequests }
export class Room extends PilotChat {
  constructor(state, env) { super(state, env); this.saved = state.storage }
  async fetch(req) {
    if (new URL(req.url).hostname !== 'test.internal') return super.fetch(req)
    return Response.json((await this.saved.get('thread')) ?? null)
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

let scripts: Promise<{ wa: string; portal: string }> | undefined
const built = () =>
  (scripts ??= (async () => ({
    wa: await bundle({ stdin: { contents: ROOM, resolveDir: sources.dir!, loader: 'ts' } }),
    portal: await bundle({
      entryPoints: [fileURLToPath(new URL('./wa-live.testing.ts', import.meta.url))],
    }),
  }))())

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

async function world(t: TestContext, over: Record<string, string> = {}, board?: Switchboard) {
  const script = await built()
  const sent: { to: string; text: { body: string } }[] = []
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
          sent.push((await req.json()) as (typeof sent)[number])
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

  const texts = (to: string) => sent.filter((m) => m.to === to).map((m) => m.text.body)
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

  /** The way a partner joins by WhatsApp today: a message, then the private form. */
  async function join(number: string, name: string) {
    const url = urlIn(await say(number, 'سجلني كمزود'))
    const fields = { name, city: 'الرياض', service: 'فني تكييف', agree: 'yes', contact: 'yes' }
    assert.equal((await form(url, fields)).status, 201)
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
      async call(path: string, body?: unknown, key?: string) {
        const headers: Record<string, string> = {}
        const jar = [self.cookie, self.flow].filter(Boolean).join('; ')
        if (jar) headers.Cookie = jar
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

  /**
   * SIMULATED: the host, having seen WhatsApp prove a number, asks the portal for a session.
   * Neither the WhatsApp worker nor any host does this today.
   */
  async function byPhone(number: string, name: string, store?: string) {
    const account = {
      name,
      city: 'الرياض',
      service: 'فني تكييف',
      receiving: true,
      consentedAt: null,
    }
    const res = await portal.fetch('https://portal.internal/verified-phone', {
      method: 'POST',
      headers: store ? { 'X-Test-Store': store } : {},
      body: JSON.stringify({ phone: number, account }),
    })
    const tab = browser(store)
    tab.cookie = ((await res.json()) as { cookie: string }).cookie.split(';')[0]
    await tab.whoAmI()
    return tab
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
    mailed,
    say,
    form,
    urlIn,
    join,
    request,
    browser,
    byPhone,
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

    const tab = await w.byPhone(PARTNER_A, 'ورشة الأفق')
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
    const tab = await w.byPhone(PARTNER_A, 'ورشة الأفق')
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
    const tab = await w.byPhone(PARTNER_A, 'ورشة الأفق')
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
    const a = await w.byPhone(PARTNER_A, 'ورشة الأفق')
    const b = await w.byPhone(PARTNER_B, 'ورشة النخيل')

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
    const a = await w.byPhone(PARTNER_A, 'ورشة الأفق')
    const b = await w.byPhone(PARTNER_B, 'ورشة النخيل')
    const mine = await a.only()
    const theirs = await b.only()
    assert.notEqual(mine.id, theirs.id)
    assert.equal((await a.call(`/requests/${theirs.id}`)).status, 404)

    assert.equal((await a.call(`/requests/${mine.id}/commands`, offer(mine, 211), 'k-1')).status, 200)
    assert.equal(
      (await b.call(`/requests/${theirs.id}/commands`, offer(theirs, 187), 'k-1')).status,
      200,
    )
    const seenByA = JSON.stringify([
      (await a.call(LIST)).body,
      (await a.call(`/requests/${mine.id}`)).body,
    ])
    for (const secret of ['187', 'ورشة النخيل', PARTNER_B]) assert.ok(!seenByA.includes(secret), secret)
    assert.deepEqual((await w.offers()).map((o) => o.price).sort(), [187, 211])
  })

  test('while the registry is closed a proven address registers nobody', async (t) => {
    const w = await world(t)
    const tab = w.browser()
    const proven = await tab.byEmail('new@demo.example')
    assert.deepEqual(proven.body, { outcome: 'no_partner', possibleDuplicate: false })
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
    assert.deepEqual(proven.body, { outcome: 'no_partner', possibleDuplicate: false })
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
    const phone = await w.byPhone(PARTNER_A, 'ورشة الأفق')
    const before = board.asked.length
    assert.equal((await phone.only()).state, 'new')
    assert.equal(board.asked.length, before)
    assert.equal((await phone.call(`/requests/${id}`)).status, 404)
  })

  test('an email typed into a WhatsApp account is never merged or registered again', async (t) => {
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

    const tab = w.browser()
    const proven = await tab.byEmail(email)
    assert.deepEqual(proven.body, { outcome: 'no_partner', possibleDuplicate: true })
    const res = await tab.call('/auth/email/register', registration(proven.challengeId), 'k-dup')
    assert.deepEqual([res.status, res.body], [409, { error: 'possible_duplicate' }])
    assert.equal(await tab.whoAmI(), null)

    // Nothing was joined to the number either: the owner of the number has no email until they link one.
    const phone = await w.byPhone(PARTNER_A, 'ورشة الأفق')
    assert.equal((await phone.call('/workspace')).body.loginEmail, null)
    const linked = await phone.call('/auth/email/link', { email })
    const linkCode = w.mailed.at(-1)!.text.match(/^\d{6}$/m)![0]
    const confirmed = await phone.call('/auth/email/link/verify', {
      challengeId: linked.body.challengeId,
      code: linkCode,
    })
    assert.equal(confirmed.status, 204)
    const after = w.browser()
    // The same address now signs in to that account because its owner linked it, and only then.
    w.mailed.length = 0
    assert.deepEqual((await after.byEmail(email)).body, { outcome: 'signed_in' })
    assert.equal((await after.whoAmI())!.businessId, (await phone.whoAmI())!.businessId)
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
    const phone = await w.byPhone(PARTNER_A, 'ورشة الأفق', 'fresh')
    const linked = await phone.call('/auth/email/link', { email })
    const res = await phone.call('/auth/email/link/verify', {
      challengeId: linked.body.challengeId,
      code: w.mailed.at(-1)!.text.match(/^\d{6}$/m)![0],
    })
    assert.deepEqual([res.status, res.body], [409, { error: 'email_taken' }])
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

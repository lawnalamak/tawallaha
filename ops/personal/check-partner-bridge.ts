// Pass a checkout of release/partner-web. Both production workers run under workerd.
// Only mail delivery and the AI response leave the workers, and both are intercepted.
import { build } from 'esbuild'
import { Miniflare, Response as LocalResponse } from 'miniflare'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { defaults, client, signIn, until, ORIGIN, type Server } from '../../e2e/personal/api.harness'
import { snapshotSchema } from '../../shared/contracts/personal'
const bundle = async (path: string) =>
  (await build({ entryPoints: [path], bundle: true, format: 'esm', write: false })).outputFiles[0].text
const mail: any[] = []
const mf = new Miniflare({
  workers: [
    {
      name: 'app',
      modules: true,
      script: await bundle('server/personal/worker.ts'),
      compatibilityDate: '2025-12-01',
      bindings: defaults,
      serviceBindings: { PARTNERS: 'portal' },
      durableObjects: {
        ACCOUNTS: { className: 'PersonalAccount', useSQLite: true },
        GATES: { className: 'PersonalGate', useSQLite: true },
      },
      outboundService: async (req) => {
        const data = (await req.json()) as any
        if (new URL(req.url).host === 'api.resend.com') {
          mail.push({ ...data, to: data.to[0] })
          return LocalResponse.json({ id: 'mail' })
        }
        assert.equal(new URL(req.url).host, 'api.openai.com')
        const input = JSON.parse(data.input.split('<data>\n')[1].split('\n</data>')[0])
        const edit = input.message.includes('تعديل')
        const reply = edit ? 'تم التعديل' : 'تم فهم طلبك'
        const model = {
          language: 'ar',
          dialect: null,
          intent: 'request',
          goal: '',
          extracted: {},
          missing: [],
          confidence: 0.9,
          taskOps: edit
            ? [
                {
                  op: 'update',
                  taskId: input.tasks[0].id,
                  constraints: input.message.includes('الصفا') ? { district: 'الصفا' } : {},
                },
              ]
            : [{ op: 'create', ref: 'a', goal: 'صيانة مكيف', constraints: { city: 'جدة' } }],
          nextStep: 'reply',
          reply,
          actions: [],
          claims: [],
          route: { role: 'answer', language: 'ar', reply, publicQuery: '' },
        }
        return LocalResponse.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: JSON.stringify(model), annotations: [] }],
            },
          ],
        })
      },
    },
    {
      name: 'portal',
      modules: true,
      script: await bundle(resolve(process.argv[2], 'server/partner/web-host.ts')),
      compatibilityDate: '2025-12-01',
      bindings: { PARTNER_SECRET: crypto.randomUUID() },
      serviceBindings: { PERSONAL: 'app' },
      durableObjects: { PARTNER_PORTAL: { className: 'PartnerPortal', useSQLite: true } },
      ratelimits: { AUTH_LIMIT: { simple: { limit: 100, period: 60 } } },
      outboundService: () => {
        throw Error('unexpected network call')
      },
    },
  ],
})
try {
  const portal = await mf.getWorker('portal')
  const srv = { mf, client: () => client(mf), fake: { mail } } as Server
  const partner = async (email: string, city: string) => {
    let owner = ''
    const jar = new Map<string, string>()
    async function call(path: string, body?: object, expected = 200, key = String(crypto.randomUUID())) {
      const res = await portal.fetch(ORIGIN + '/partner/v1' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          origin: ORIGIN,
          'cf-connecting-ip': '192.0.2.100',
          'content-type': 'application/json',
          cookie: [...jar.values()].join('; '),
          'x-partner-identity': owner,
          'idempotency-key': key,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      for (const c of res.headers.getSetCookie()) jar.set(c.split('=')[0], c.split(';')[0])
      const raw = await res.text()
      assert.equal(res.status, expected, path + ' ' + raw.slice(0, 200))
      return JSON.parse(raw || 'null')
    }
    assert.equal((await call('/availability')).email, true)
    const { challengeId } = await call('/auth/email/start', { email })
    const code = mail.find((m) => m.to === email).text.match(/\d{6}/)[0]
    assert.equal((await call('/auth/email/verify', { challengeId, code })).outcome, 'no_partner')
    const user = await call('/auth/email/register', {
      challengeId,
      type: 'individual',
      name: 'فني تجريبي',
      city,
      service: 'صيانة مكيف',
      consent: true,
    })
    owner = [user.businessId, user.employeeId, user.role].join(':')
    return call
  }
  const a = await signIn(srv, 'a@example.com'),
    b = await signIn(srv, 'b@example.com')
  assert.equal((await a.c.get('/health')).json.providers, true)
  assert.equal((await a.c.post('/internal/opportunities', {})).status, 404)
  assert.equal((await portal.fetch(ORIGIN + '/opportunities', { method: 'POST' })).status, 404)
  const business = await partner('shop@example.com', 'جدة')
  const other = await partner('other@example.com', 'الرياض')
  await other('/workspace/actions', { type: 'accept_opportunities' })
  const command = async (input: object) => a.c.post('/commands', { id: crypto.randomUUID(), ...input })
  await command({
    type: 'message.send',
    text: 'صيانة مكيف عندي بريدي الشخصي private@example.com',
    attachments: [],
  })
  const get = async () => snapshotSchema.parse((await a.c.get('/snapshot')).json)
  const r = (await until(get, (s) => !!s.requests.length)).requests[0]
  const share = {
    type: 'request.quotes',
    requestId: r.id,
    city: 'جدة',
    service: 'صيانة مكيف',
    need: 'أحتاج تنظيف مكيف',
    consent: true,
  }
  assert.equal((await command({ ...share, consent: false })).status, 400)
  assert.equal((await command({ ...share, need: 'راسلني على ٠٥٠٠٠٠٠٠٠٠' })).status, 400)
  assert.equal((await b.c.post('/commands', { id: crypto.randomUUID(), ...share })).status, 400)
  const noMatch = await command(share)
  assert.equal(noMatch.json.requests?.[0].invited, 0, noMatch.raw)
  await business('/workspace/actions', { type: 'accept_opportunities' })
  const submitted = await command(share)
  assert.equal(submitted.json.requests[0].invited, 1)
  const board = await business('/dashboard')
  assert.equal(board.counts.new, 1)
  assert.equal((await other('/dashboard')).counts.all, 0)
  const path = '/requests/' + board.urgent[0].requestId
  const item = await business(path)
  assert.equal(item.need, share.need)
  assert.doesNotMatch(JSON.stringify(item), /example.com|@|private|batch/)
  await other(path, undefined, 404)
  const offer = {
    form: 'detailed',
    kind: 'total',
    price: 100,
    currency: 'SAR',
    extras: [{ label: 'تنقل', amount: 12 }],
    startsAt: new Date(Date.now() + 3600000).toISOString(),
    durationMinutes: 45,
    terms: 'تنظيف',
    warranty: 'أسبوع',
    validUntil: new Date(Date.now() + 7200000).toISOString(),
    note: 'بعد العصر',
    attachments: [],
  }
  const send = { type: 'send_offer', offer }
  await business(path + '/commands', send, 200, 'once')
  await business(path + '/commands', send, 200, 'once')
  const got = await get()
  assert.equal(got.offers.length, 1)
  assert.equal(got.offers[0].requestId, r.id)
  assert.equal(got.offers[0].fees[0].amount, 12)
  assert.equal(got.offers[0].provider.verified, false)
  assert.equal(got.offers[0].price, 100)
  assert.equal((await get()).notifications.length, 1)
  assert.equal((await b.c.get('/snapshot')).json.offers.length, 0)
  await business(path + '/commands', { type: 'revise_offer', offer: { ...offer, price: 90 } })
  const revised = await get()
  assert.equal(revised.offers[0].previousPrice, 100)
  assert.equal(revised.offers.length, 1)
  assert.equal(revised.offers[0].price, 90)
  async function chat(text: string) {
    const id = crypto.randomUUID()
    const response = await command({ id, type: 'message.send', requestId: r.id, text, attachments: [] })
    assert.equal(response.status, 200)
    const snapshot = await until(get, (s) =>
      s.messages.some((m) => m.replyTo === id && m.from === 'assistant'),
    )
    const reply = snapshot.messages.find((m) => m.replyTo === id && m.from === 'assistant')!
    return { snapshot, reply }
  }
  const vague = await chat('أبي تعديل')
  assert.doesNotMatch(vague.reply.text, /تم التعديل/)
  assert.equal(vague.snapshot.requests[0].detail, r.detail)
  assert.equal(vague.snapshot.offers[0].state, 'active')
  assert.equal((await business(path)).need, share.need)
  const change = 'تعديل الحي إلى الصفا'
  const edited = await chat(change)
  assert.match(edited.reply.text, /العروض السابقة/)
  assert.equal(edited.snapshot.requests[0].detail, r.detail + '\n' + change)
  assert.equal(edited.snapshot.requests[0].status, 'received')
  assert.equal(edited.snapshot.requests[0].invited, undefined)
  assert.equal(edited.snapshot.offers[0].state, 'withdrawn')
  await business(path, undefined, 404)
  assert.equal((await business('/dashboard')).counts.all, 0)
  assert.equal((await b.c.get('/snapshot')).json.offers.length, 0)

  // A second invitation always requires fresh consent and an explicitly redacted description.
  assert.equal((await command({ ...share, consent: false })).status, 400)
  const fresh = await command({ ...share, need: 'تنظيف مكيف في حي الصفا' })
  assert.equal(fresh.json.requests[0].invited, 1)
  const nextPath = '/requests/' + (await business('/dashboard')).urgent[0].requestId
  assert.notEqual(nextPath, path)
  assert.doesNotMatch(JSON.stringify(await business(nextPath)), /example.com|private|تعديل الحي/)
  await business(nextPath + '/commands', send)
  const current = await get()
  assert.deepEqual(
    current.offers.map((o) => o.state),
    ['withdrawn', 'active'],
  )
  await business(nextPath + '/commands', { type: 'withdraw_offer', reason: '' })
  assert.equal((await get()).offers[1].state, 'withdrawn')
  assert.equal((await command({ type: 'request.cancel', requestId: r.id })).status, 200)
  await business(nextPath, undefined, 404)
  console.log(
    'PASS both workers: email, consent, city/service, isolation, quote, retry, update, no-op, chat edit, renewed consent, withdrawal, cancellation',
  )
} finally {
  await mf.dispose()
}

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

const endpoint = 'https://pilot.example/webhook'
const first = '12025550101'
const second = '12025550102'
const settings = {
  WABA_ID: '11',
  PHONE_ID: '22',
  META_APP_SECRET: 'fixture-sign',
  WA_VERIFY_TOKEN: 'fixture-verify',
  WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai',
  GRAPH_VERSION: 'v24.0',
  OPENAI_MODEL: 'test',
  PILOT: 'on',
  PILOT_SENDERS: first + ',' + second,
}
// One sender's messages are never stamped with the same second, as typed messages are not
const clocks = new Map<string, number>()
function msg(from: string, id: string, body: string, age = 0) {
  const now = Math.floor(Date.now() / 1000)
  const timestamp = age ? now - age : Math.max(now, (clocks.get(from) ?? 0) + 1)
  if (!age) clocks.set(from, timestamp)
  return { from, id, type: 'text', text: { body }, timestamp }
}
async function waitForCount(values: unknown[], n: number) {
  for (let i = 0; i < 100 && values.length < n; i++) await pause(50)
  assert.equal(values.length, n)
}
function understood(goal: string, ops?: unknown[]) {
  const route = { role: 'clarify', language: 'ar', reply: 'وش الميزانية؟', publicQuery: '' }
  const text = JSON.stringify({
    language: 'ar',
    dialect: null,
    intent: 'request',
    goal,
    extracted: {},
    missing: [],
    confidence: 0.9,
    taskOps: ops ?? [{ op: 'create', ref: 'a', goal, constraints: {} }],
    nextStep: 'ask',
    reply: route.reply,
    actions: [],
    claims: [],
    route,
  })
  return { output: [{ type: 'message', content: [{ type: 'output_text', text }] }], status: 'completed' }
}
async function harness(
  t: TestContext,
  bindings: Record<string, string> = settings,
  voiceMock?: (url: URL, req: { json(): Promise<unknown> }) => Promise<Response>,
  graphMock?: (attempt: number) => Response | undefined,
  moduleMock?: {
    understand(
      message: string,
      tasks: { id: string; goal: string; constraints: Record<string, string> }[],
    ): unknown[]
  },
) {
  clocks.clear()
  const { outputFiles } = await build({
    entryPoints: ['server/wa/worker.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
  })
  const sent: { to: string; text: { body: string } }[] = []
  const prompts: string[][] = []
  const mf = new Miniflare({
    script: outputFiles[0].text,
    modules: true,
    compatibilityDate: '2025-12-01',
    durableObjects: { CHATS: { className: 'PilotChat', useSQLite: true } },
    bindings,
    outboundService: async (req: { url: string; json(): Promise<unknown> }) => {
      const url = new URL(req.url)
      if (url.hostname === 'api.vapi.ai' && voiceMock) return voiceMock(url, req)
      if (url.hostname === 'api.openai.com' && url.pathname === '/v1/responses') {
        const body = (await req.json()) as { input: { content: string }[] | string }
        if (typeof body.input === 'string') {
          const data = JSON.parse(body.input.replace(/^<data>\n|\n<\/data>[\s\S]*$/g, '')) as {
            message: string
            tasks: { goal: string }[]
          }
          prompts.push([data.message, ...data.tasks.map((task) => task.goal)])
          const ops = moduleMock?.understand(data.message, data.tasks as never)
          return Response.json(understood(data.message, ops))
        }
        prompts.push(body.input.map((m) => m.content))
        const text = JSON.stringify({
          role: 'clarify',
          language: 'ar',
          reply: 'وش الميزانية؟',
          publicQuery: '',
        })
        return Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        })
      }
      if (url.href === 'https://graph.facebook.com/v24.0/22/messages') {
        sent.push((await req.json()) as (typeof sent)[number])
        return graphMock?.(sent.length) ?? Response.json({ messages: [{ id: 'wamid.' + sent.length }] })
      }
      throw new Error('Unexpected external request')
    },
  })
  t.after(() => mf.dispose())
  const post = (messages: unknown[], secret = settings.META_APP_SECRET, statuses: unknown[] = []) => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '11',
          changes: [
            { field: 'messages', value: { metadata: { phone_number_id: '22' }, messages, statuses } },
          ],
        },
      ],
    })
    const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
    return mf.dispatchFetch(endpoint, {
      method: 'POST',
      headers: { 'x-hub-signature-256': signature, 'Content-Type': 'application/json' },
      body,
    })
  }
  const receipt = (to: string, index: number, status: string, secret?: string) =>
    post([], secret, [{ recipient_id: to, id: 'wamid.' + index, status }])
  return { mf, post, sent, prompts, receipt }
}
test('isolated Worker + Durable Objects: signed webhook, actual alarm queue and intercepted AI/Graph', async (t) => {
  const { mf, post, sent, prompts } = await harness(t)
  assert.equal(
    (
      await mf.dispatchFetch(
        endpoint + '?hub.mode=subscribe&hub.challenge=ok&hub.verify_token=fixture-verify',
      )
    ).status,
    200,
  )
  assert.equal(
    (await mf.dispatchFetch(endpoint + '?hub.mode=subscribe&hub.challenge=ok&hub.verify_token=bad'))
      .status,
    403,
  )
  assert.equal((await mf.dispatchFetch('https://pilot.example/lab')).status, 404)
  const policy = 'https://pilot.example/privacy'
  const page = await mf.dispatchFetch(policy)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type') ?? '', /text\/html; charset=utf-8/)
  const html = await page.text()
  assert.match(html, /شركة سطرين ملونة/)
  assert.match(html, /mailto:satrinstore@gmail\.com/)
  assert.doesNotMatch(html, /fixture-|<script|<form|مسودة/)
  const head = await mf.dispatchFetch(policy + '/', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal((await mf.dispatchFetch(policy, { method: 'POST' })).status, 405)
  const a = msg(first, 'wamid.a', 'أبي شقة')
  assert.equal((await post([a], 'wrong')).status, 403)
  assert.equal(
    (await post([a, a, msg('12025550103', 'other', 'خاص'), msg(second, 'stale', 'قديم', 86400)])).status,
    200,
  )
  assert.equal((await post([a])).status, 200)
  await waitForCount(sent, 1)
  assert.equal(sent[0].to, first)
  assert.equal(sent[0].text.body, 'وش الميزانية؟')
  await post([msg(second, 'wamid.b', 'أبي سيارة')])
  await waitForCount(sent, 2)
  assert.equal(sent[1].to, second)
  assert.deepEqual(prompts[1], ['أبي سيارة'])
  await post([
    msg(first, 'wamid.c', '٣٠ ألف'),
    msg(first, 'wamid.d', 'طلب جديد'),
    msg(first, 'wamid.e', 'أبي كرسي'),
  ])
  await waitForCount(sent, 5)
  assert.deepEqual(prompts[2], ['أبي شقة', 'وش الميزانية؟', '٣٠ ألف'])
  assert.deepEqual(prompts[3], ['أبي كرسي'])
  assert.match(sent[3].text.body, /مسحت سياق/)
  assert.deepEqual(
    sent.map((x) => x.to),
    [first, second, first, first, first],
  )
})

test('public launch isolates five simultaneous senders, follow-ups and new topics', async (t) => {
  const { post, sent, prompts } = await harness(t, {
    ...settings,
    AUDIENCE: 'public',
    PILOT_SENDERS: '',
    PUBLIC_FROM: new Date(Date.now() - 60000).toISOString(),
  })
  const requests = [
    'تعطلت سيارتي',
    'أبي شقة بالرياض',
    'أحتاج فني تكييف',
    'قارن عروض نقل',
    'أبحث عن طابعة',
  ]
  const people = requests.map((_, i) => '1202555012' + i)
  await post([msg(people[0], 'old', 'قبل التشغيل', 120)])
  await Promise.all(requests.map((q, i) => post([msg(people[i], 'new.' + i, q)])))
  await waitForCount(sent, people.length)
  assert.deepEqual(sent.map((s) => s.to).sort(), people)
  assert.deepEqual(prompts.map((p) => p[0]).sort(), [...requests].sort())
  await Promise.all(people.map((n, i) => post([msg(n, 'follow.' + i, 'ميزانيتي ' + i)])))
  await waitForCount(sent, people.length * 2)
  for (const [i, q] of requests.entries()) {
    assert.deepEqual(
      prompts.find((p) => p.at(-1) === 'ميزانيتي ' + i),
      [q, 'وش الميزانية؟', 'ميزانيتي ' + i],
    )
  }
  await post([msg(people[0], 'reset', 'طلب جديد: أبي مكتب'), msg(people[0], 'after', 'خشبي')])
  await waitForCount(sent, 12)
  assert.deepEqual(prompts.at(-2), ['أبي مكتب'])
  assert.deepEqual(prompts.at(-1), ['أبي مكتب', 'وش الميزانية؟', 'خشبي'])
})

test('text-only trial works without model credentials and separates public requests', async (t) => {
  const { OPENAI_API_KEY: _unused, ...meta } = settings
  const { post, sent, prompts } = await harness(t, {
    ...meta,
    AUDIENCE: 'public',
    PUBLIC_FROM: new Date(Date.now() - 30000).toISOString(),
    REPLY_MODE: 'draft-trial',
    PILOT_SENDERS: '',
  })
  const other = '12025550177'
  const req = msg(other, 'draft2', 'ابي شقة بالرياض')
  await post([
    msg(other, 'old', 'لا ترد', 120),
    msg(other, 'draft1', 'هلا'),
    req,
    req,
    msg(second, 'draft3', 'تعطلت سيارتي'),
  ])
  await waitForCount(sent, 3)
  assert.match(sent.find((x) => x.to === second)!.text.body, /سطحة/)
  assert.match(sent.filter((x) => x.to === other)[0].text.body, /تولاها/)
  assert.match(sent.filter((x) => x.to === other)[1].text.body, /إيجار أو تمليك/)
  await post([
    msg(other, 'draft4', 'الملقا ٣٠ ألف'),
    msg(other, 'draft5', 'طلب جديد أبي فني مكيف'),
    msg(other, 'draft6', 'سبليت'),
  ])
  await waitForCount(sent, 6)
  assert.match(sent[3].text.body, /شقة بالرياض، الملقا/)
  assert.doesNotMatch(sent[3].text.body, /سيارتي/)
  assert.match(sent[5].text.body, /مكيف، سبليت/)
  assert.doesNotMatch(sent[5].text.body, /الملقا|سيارتي/)
  assert.equal(prompts.length, 0)
})

test('assistant greets only a standalone greeting and reads an attached request immediately', async (t) => {
  const { post, sent, prompts } = await harness(t, { ...settings, REPLY_MODE: 'assistant' })
  await post([msg(first, 'salute', 'السلام عليكم'), msg(first, 'ask', 'هلا أبي شقة في الرياض')])
  await waitForCount(sent, 2)
  assert.match(sent[0].text.body, /^وعليكم السلام/)
  assert.deepEqual(prompts, [['هلا أبي شقة في الرياض']])
})

test('welcome explains the enabled features without promising external execution', async (t) => {
  const { post, sent, prompts } = await harness(t, {
    ...settings,
    REPLY_MODE: 'assistant',
    ENABLE_SEARCH: 'on',
    ENABLE_MEDIA: 'on',
  })
  await post([msg(first, 'hello', 'هلا'), msg(second, 'features', 'وش تقدر تسوي؟')])
  await waitForCount(sent, 2)
  assert.equal(prompts.length, 0)
  for (const { text } of sent) {
    assert.match(text.body, /أبحث.*أقارن/)
    assert.match(text.body, /صوت أو صورة/)
  }
  assert.match(sent.find((s) => s.to === second)!.text.body, /ما أتواصل/)
})

test('public WhatsApp chats keep greetings, follow-ups and media errors isolated by sender', async (t) => {
  const { post, sent, prompts } = await harness(t, {
    ...settings,
    AUDIENCE: 'public',
    PUBLIC_FROM: new Date(Date.now() - 60000).toISOString(),
    REPLY_MODE: 'assistant',
    ENABLE_SEARCH: 'on',
    ENABLE_MEDIA: 'on',
  })
  const greetings = [
    ['مرحبا', /يا هلا/, /المرفق/],
    ['Hello!', /Hi 👋/, /attachment/],
    ['السلام علیکم', /وعلیکم السلام/, /فائل/],
    ['नमस्ते', /नमस्ते/, /फ़ाइल/],
    ['হ্যালো', /স্বাগতম/, /ফাইল/],
    ['Namaste', /Namaste/, /File samajh/],
  ] as const
  const people = greetings.map((_, i) => '1202555013' + i)
  await Promise.all(
    greetings.map(([text], i) =>
      post([msg(people[i], 'g' + i, text), { ...msg(people[i], 'f' + i, ''), type: 'sticker' }]),
    ),
  )
  await waitForCount(sent, people.length * 2)
  for (const [i, [, welcome, media]] of greetings.entries()) {
    const replies = sent.filter((s) => s.to === people[i])
    assert.match(replies[0].text.body, welcome)
    assert.match(replies[1].text.body, media)
  }
  await post([msg(people[1], 'switch', 'আপনি কি করতে পারেন?'), msg(people[1], 'reset', 'نئی درخواست')])
  await waitForCount(sent, 14)
  assert.match(sent[12].text.body, /প্রশ্নের উত্তর/)
  assert.match(sent[13].text.body, /گفتگو/)
  assert.equal(prompts.length, 0)
  await post([msg(people[1], 'actual', 'नमस्ते, मुझे मदद चाहिए')])
  await waitForCount(sent, 15)
  assert.deepEqual(prompts, [['नमस्ते, मुझे मदद चाहिए']])
})

const liveTasks = { ...settings, TASKS_ORIGIN: 'https://pilot.example', REPLY_MODE: 'assistant' }
test('approved quote URL collects a private quote, alerts only requester, and closes immediately', async (t) => {
  const { post, sent, mf, prompts } = await harness(t, liveTasks)
  let n = 0
  async function say(text: string, from = first) {
    const count = sent.length
    await post([msg(from, 'quote' + ++n, text)])
    await waitForCount(sent, count + 1)
    return sent.at(-1)!.text.body
  }
  const preview = await say('اجمع لي عروض لصيانة مكيف في الجبيل')
  assert.match(preview, /اعتمد الرابط/)
  assert.doesNotMatch(preview, /https/)
  assert.match(await say('اعتمد الرابط', second), /ما عندك/)
  const link = (await say('اعتمد الرابط')).match(/https:\/\/[^\s]+/)![0]
  const view = await mf.dispatchFetch(link)
  assert.equal(view.status, 200)
  const doc = await view.text()
  assert.match(doc, /لصيانة مكيف في الجبيل/)
  assert.ok(!doc.includes(first))
  const token = doc.match(/name="nonce" value="([0-9a-f]+)"/)![1]
  const data = new URLSearchParams({
    name: 'ورشة الاختبار',
    slot: 'اليوم بعد العصر',
    price: '١٢٠',
    kind: 'total',
    currency: 'SAR',
    nonce: token,
    agree: 'yes',
  })
  async function bid(origin = liveTasks.TASKS_ORIGIN) {
    return mf.dispatchFetch(link, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: data.toString(),
    })
  }
  assert.equal((await bid('https://other.example')).status, 400)
  assert.equal((await bid()).status, 201)
  assert.equal((await bid()).status, 200)
  assert.doesNotMatch(await (await mf.dispatchFetch(link)).text(), /ورشة الاختبار/)
  await waitForCount(sent, 4)
  assert.equal(sent[3].to, first)
  assert.match(sent[3].text.body, /120 SAR/)
  assert.match(await say('عروضي', second), /ما عندك/)
  assert.match(await say('إلغاء الطلب'), /أغلقت/)
  assert.equal((await mf.dispatchFetch(link)).status, 404)
  assert.equal((await bid()).status, 404)
  assert.equal(prompts.length, 0)
})
test('reminder list and cancellation are per sender, independent of chat subjects', async (t) => {
  const { post, sent, prompts } = await harness(t, liveTasks)
  await post([
    msg(first, 'rem1', 'ذكرني بعد ١٠ دقائق أراجع الطلب'),
    msg(first, 'rem2', 'طلب جديد'),
    msg(first, 'rem3', 'تذكيراتي'),
  ])
  await waitForCount(sent, 3)
  assert.match(sent[0].text.body, /ضبطت/)
  assert.match(sent[2].text.body, /أراجع الطلب/)
  await post([msg(second, 'rem4', 'تذكيراتي'), msg(first, 'rem5', 'ألغ التذكير رقم ١')])
  await waitForCount(sent, 5)
  assert.match(sent.find((m) => m.to === second)!.text.body, /ما عندك/)
  assert.match(sent.filter((m) => m.to === first).at(-1)!.text.body, /ألغيت/)
  assert.equal(prompts.length, 0)
})

test(
  'a timed reminder fires once on the live alarm clock with delivery intercepted',
  { skip: process.env.CHECK_TIMER !== '1', timeout: 80000 },
  async (t) => {
    const { post, sent } = await harness(t, liveTasks)
    const start = Date.now()
    const item = msg(first, 'timed', 'ذكرني بعد دقيقة أراجع الطلب')
    await post([item, item])
    await waitForCount(sent, 1)
    assert.match(sent[0].text.body, /ضبطت/)
    await pause(58000)
    assert.equal(sent.length, 1)
    await waitForCount(sent, 2)
    assert.ok(Date.now() - start >= 59950)
    assert.equal(sent[1].to, first)
    assert.equal(sent[1].text.body, 'تذكير #1 · أراجع الطلب')
    await pause(1000)
    assert.equal(sent.length, 2)
  },
)

test('stop immediately closes links and clears alerts without resetting another sender', async (t) => {
  const { mf, post, sent, prompts } = await harness(t, liveTasks)
  await post([
    msg(first, 'a', 'Get quotes for AC Repair'),
    msg(first, 'b', 'Approve link'),
    msg(first, 'c', 'Remind me to call in 5 minutes'),
  ])
  await waitForCount(sent, 3)
  const link = sent[1].text.body.match(/https:\/\/[^\s]+/)![0]
  assert.match(sent[2].text.body, /scheduled/)
  await post([msg(first, 'd', 'إيقاف التنبيهات'), msg(first, 'e', 'تذكيراتي')])
  await waitForCount(sent, 5)
  assert.equal((await mf.dispatchFetch(link)).status, 404)
  assert.match(sent[3].text.body, /أوقفت/)
  assert.match(sent[4].text.body, /ما عندك/)
  assert.equal(prompts.length, 0)
})

test('opted in provider and requester use separate threads, bid, negotiate once, then revoke', async (t) => {
  const { sent, post, mf, receipt } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  const say = async (text: string, from = first, n = 1) => {
    const before = sent.length
    await post([msg(from, 'partner' + ++seq, text)])
    await waitForCount(sent, before + n)
    return sent.at(-1)!.text.body
  }
  const url = (s: string) => s.match(/https:\/\/[^\s]+/)![0]
  const form = (target: string, fields: Record<string, string>) =>
    mf.dispatchFetch(target, {
      method: 'POST',
      headers: { origin: liveTasks.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const signup = url(await say('سجلني كمزود', second))
  assert.match(signup, /\/partner\//)
  assert.equal((await mf.dispatchFetch(signup)).status, 200)
  const entry = { contact: 'yes', name: 'ورشة اختبار', service: 'صيانة مكيفات', city: 'الرياض' }
  assert.equal((await form(signup, entry)).status, 400)
  assert.equal((await form(signup, { ...entry, agree: 'yes' })).status, 201)
  assert.equal((await form(signup, { ...entry, agree: 'yes' })).status, 404)
  assert.match(await say('اجمع لي عروض لصيانة مكيف بجدة'), /ما لقيت/)
  assert.match(await say('أرسل لهم'), /قائمة حديثة/)
  const preview = await say('اجمع لي عروض لإصلاح مكيف بالرياض قبل المغرب، ميزانيتي ٥٠٠ ريال سعودي')
  assert.match(preview, /ورشة اختبار/)
  assert.doesNotMatch(preview, /٥٠٠|500|https|12025550/)
  assert.match(await say('أرسل لهم', first, 2), /1 من 1/)
  const notification = sent.at(-2)!
  const inviteId = sent.length - 1
  assert.equal((await receipt(second, inviteId, 'delivered', 'invalid')).status, 403)
  await receipt(first, inviteId, 'delivered')
  assert.match(await say('وش صار'), /ما تأكد الاستلام/)
  await receipt(second, inviteId, 'failed')
  assert.match(await say('وش صار'), /تعذّر التسليم 1/)
  for (const event of ['delivered', 'delivered', 'sent', 'read', 'failed']) {
    assert.equal((await receipt(second, inviteId, event)).status, 200)
  }
  assert.match(await say('وش صار'), /وصلت الدعوة إلى 1 من 1/)
  assert.equal(sent.filter((x) => x.to === second && x.text.body.includes('/bid/')).length, 1)
  assert.equal(notification.to, second)
  // A randomly generated ticket can itself contain the digits 500. Validate its shape,
  // then check the message outside those opaque identifiers for private information.
  const publicText = notification.text.body
    .replace(/\/bid\/[a-f0-9]{64}\/[a-f0-9]{32}(?=\s|$)/g, '/bid/')
    .replace(/متاح [a-f0-9]{8}»/g, 'متاح»')
  assert.doesNotMatch(publicText, /المغرب|500|٥٠٠|12025550101/)
  assert.match(
    url(notification.text.body),
    /^https:\/\/pilot\.example\/bid\/[a-f0-9]{64}\/[a-f0-9]{32}$/,
  )
  const bid = url(notification.text.body)
  assert.match(bid, /\/bid\//)
  assert.match(await say('ارسل لهم'), /1 من 1/)
  const html = await (await mf.dispatchFetch(bid)).text()
  assert.match(html, /المغرب/)
  assert.doesNotMatch(html, /500 ريال|٥٠٠|12025550/)
  const data = {
    name: 'مزوّر',
    price: '300',
    kind: 'total',
    currency: 'SAR',
    slot: 'بعد ساعة',
    agree: 'yes',
  }
  const count = sent.length
  assert.equal((await form(bid, data)).status, 201)
  assert.equal((await form(bid, data)).status, 200)
  await waitForCount(sent, count + 1)
  assert.equal(sent.at(-1)!.to, first)
  assert.match(sent.at(-1)!.text.body, /ورشة اختبار.*300 SAR/)
  assert.doesNotMatch(sent.at(-1)!.text.body, /مزوّر|wa.me/)
  assert.match(await say('اطلب تخفيض ١', first, 2), /طلب التخفيض/)
  assert.match(await say('اطلب تخفيض ١'), /ما فيه/)
  assert.equal((await form(bid, { ...data, price: '305' })).status, 400)
  assert.equal((await form(bid, { ...data, price: '250', currency: 'USD' })).status, 400)
  const more = sent.length
  assert.equal((await form(bid, { ...data, price: '250', contact: 'yes' })).status, 201)
  await waitForCount(sent, more + 1)
  assert.match(sent.at(-1)!.text.body, /250 SAR.*قبل التخفيض 300 SAR/)
  assert.ok(sent.at(-1)!.text.body.includes('https://wa.me/' + second))
  assert.match(await say('أوقف استقبال الطلبات', second), /أوقفت/)
  assert.equal((await mf.dispatchFetch(bid)).status, 404)
  assert.match(await say('إلغاء الطلب'), /أغلقت/)
  assert.match(await say('اجمع لي عروض لإصلاح مكيف بالرياض'), /ما لقيت/)
  assert.equal((await mf.dispatchFetch('https://pilot.example/invite')).status, 404)
})

test('weekly calendar bytes are available only to the private link and revoked on clear', async (t) => {
  const { post, sent, mf } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  await post([msg(first, 'cal1', 'ذكرني كل يوم الساعة ٩ الصبح أتصل بالمحل')])
  await waitForCount(sent, 1)
  const link = sent[0].text.body.match(/https:\/\/[^\s]+/)![0]
  const file = await mf.dispatchFetch(link)
  assert.match(file.headers.get('content-type')!, /text\/calendar/)
  assert.match(await file.text(), /RRULE:FREQ=DAILY/)
  await post([msg(first, 'cal2', 'امسح المحادثة')])
  await waitForCount(sent, 2)
  assert.equal((await mf.dispatchFetch(link)).status, 404)
})

test('signed WhatsApp flow from a provider opt-in through selection, confirmation and completion', async (t) => {
  const { sent, post, mf, prompts } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  async function say(from: string, text: string, count = 1) {
    const before = sent.length
    assert.equal((await post([msg(from, 'booking' + ++seq, text)])).status, 200)
    await waitForCount(sent, before + count)
    return sent.slice(before)
  }
  const url = (s: string) => s.match(/https:\/\/[^\s]+/)![0]
  const form = (target: string, fields: Record<string, string>) =>
    mf.dispatchFetch(target, {
      method: 'POST',
      headers: { origin: liveTasks.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const signup = url((await say(second, 'سجلني كمزود'))[0].text.body)
  assert.equal(
    (
      await form(signup, {
        name: 'ورشة اختبار',
        city: 'الرياض',
        service: 'فني تكييف',
        agree: 'yes',
        contact: 'yes',
      })
    ).status,
    201,
  )
  const preview = await say(
    first,
    'اجمع لي عروض لصيانة مكيف بالرياض قبل المغرب، ميزانيتي ٥٠٠ ريال سعودي',
  )
  assert.match(preview[0].text.body, /ورشة اختبار/)
  const bid = url((await say(first, 'أرسل للأول فقط', 2)).find((s) => s.to === second)!.text.body)
  assert.match(await (await mf.dispatchFetch(bid)).text(), /name="coordinate"/)
  const before = sent.length
  assert.equal(
    (
      await form(bid, {
        price: '120',
        slot: 'بعد ٢٠ دقيقة',
        kind: 'total',
        currency: 'SAR',
        agree: 'yes',
        coordinate: 'yes',
        contact: 'yes',
      })
    ).status,
    201,
  )
  await waitForCount(sent, before + 1)
  assert.match(sent.at(-1)!.text.body, /اعتمد 1/)
  assert.match((await say(first, 'مين يوصل أسرع؟'))[0].text.body, /20 دقيقة/)
  assert.match((await say(first, 'اعتمد الأول'))[0].text.body, /بانتظار اعتمادك/)
  const receipt = await say(first, 'أكد الموعد', 2)
  const note = receipt.find((s) => s.to === second)!.text.body
  const code = note.match(/أوافق ([a-f\d]{8})/)![1]
  assert.doesNotMatch(note, /٥٠٠|500|12025550101/)
  assert.match(receipt.find((s) => s.to === first)!.text.body, /بانتظار رد/)
  assert.match((await say(first, 'أوافق ' + code))[0].text.body, /غير صالح/)
  for (const [command, expected] of [
    ['أوافق', /أكّد المزوّد/],
    ['بدأت', /بدأ العمل/],
    ['انتهيت', /انتهاء العمل/],
  ] as const) {
    const updates = await say(second, command + ' ' + code, 2)
    assert.match(updates.find((s) => s.to === first)!.text.body, expected)
  }
  const completed = await say(first, 'تم التنفيذ', 2)
  assert.match(completed.find((s) => s.to === first)!.text.body, /اكتمال/)
  assert.match((await say(first, 'وش صار'))[0].text.body, /اكتمال/)
  assert.match((await say(second, 'أوافق ' + code))[0].text.body, /غير صالح/)
  assert.equal(prompts.length, 0)
})

test('a decline automatically proposes a new local provider, requires fresh consent and preserves the original request', async (t) => {
  const third = '12025550103'
  const { sent, post, mf } = await harness(t, {
    ...liveTasks,
    PILOT_SENDERS: [first, second, third].join(','),
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  async function say(from: string, text: string, count = 1) {
    const before = sent.length
    await post([msg(from, 'replacement' + ++seq, text)])
    await waitForCount(sent, before + count)
    return sent.slice(before)
  }
  const url = (body: string) => body.match(/https:\/\/[^\s]+/)![0]
  const form = (target: string, fields: Record<string, string>) =>
    mf.dispatchFetch(target, {
      method: 'POST',
      headers: { origin: liveTasks.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  for (const [phone, name] of [
    [second, 'ورشة الأفق'],
    [third, 'ورشة البديل'],
  ]) {
    const link = url((await say(phone, 'سجلني كمزود'))[0].text.body)
    assert.equal(
      (await form(link, { name, city: 'الرياض', service: 'فني تكييف', agree: 'yes', contact: 'yes' }))
        .status,
      201,
    )
  }
  await say(first, 'اجمع لي عروض لصيانة مكيف بالرياض')
  const bid = url((await say(first, 'أرسل للأول فقط', 2)).find((s) => s.to === second)!.text.body)
  const n = sent.length
  assert.equal(
    (
      await form(bid, {
        price: '120',
        slot: 'بعد ساعة',
        kind: 'total',
        currency: 'SAR',
        agree: 'yes',
        coordinate: 'yes',
        contact: 'yes',
      })
    ).status,
    201,
  )
  await waitForCount(sent, n + 1)
  await say(first, 'اعتمد الأول')
  const msgToProvider = (await say(first, 'أكد الموعد', 2)).find((s) => s.to === second)!.text.body
  const code = msgToProvider.match(/أوافق ([a-f\d]{8})/)![1]
  const notice = (await say(second, 'أعتذر ' + code, 2)).find((s) => s.to === first)!.text.body
  assert.match(notice, /اعتذر/)
  assert.match(notice, /ورشة البديل/)
  assert.equal(sent.filter((s) => s.to === third).length, 1)
  const replacement = await say(first, 'أرسل لهم', 2)
  assert.ok(replacement.every((m) => m.to !== second))
  const newBid = url(replacement.find((m) => m.to === third)!.text.body)
  assert.match(await (await mf.dispatchFetch(newBid)).text(), /صيانة مكيف بالرياض/)
  assert.match((await say(second, 'أوافق ' + code))[0].text.body, /غير صالح/)
})

test('guest starts in WhatsApp, quotes without joining and shares no number by default', async (t) => {
  const { sent, post, mf, prompts } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  async function say(text: string, from = first) {
    const n = sent.length
    await post([msg(from, 'guest' + ++seq, text)])
    await waitForCount(sent, n + 1)
    return sent.at(-1)!.text.body
  }
  const landing = await mf.dispatchFetch('https://pilot.example/partners')
  assert.match(await landing.text(), /wa.me\/966530999475/)
  assert.match(await say('جهز للمحل ٠٥٠١٢٣٤٥٦٧'), /اعتمد الرابط/)
  await say('اجمع لي عروض لصيانة مكيف بالرياض')
  const approved = await say('اعتمد الرابط')
  assert.match(approved, /wa.me\/\?text=/)
  const link = approved.match(/https:\/\/pilot.example\/q\/\S+/)![0]
  const draft = await say('جهز للمحل ٠٥٠١٢٣٤٥٦٧')
  assert.match(draft, /wa.me\/966501234567\?text=/)
  assert.ok(sent.every((x) => x.to === first))
  const body = await (await mf.dispatchFetch(link)).text()
  const start = new URL(body.match(/https:\/\/wa.me\/966530999475\?text=[^"]+/)![0]).searchParams.get(
    'text',
  )!
  assert.match(await say(start), /مغلق/)
  const review = await say(start, second)
  assert.match(review, /مكيف/)
  const cmd = review.match(/عرض [a-f0-9]{8}/)![0]
  const bid = cmd + ' | محل الندى | ١٢٠ ريال | بعد ساعة'
  assert.match(await say(bid, second), /وصل عرضك/)
  await waitForCount(sent, seq + 1)
  assert.equal(sent.at(-1)!.to, first)
  assert.match(sent.at(-1)!.text.body, /محل الندى.*120 SAR/)
  assert.doesNotMatch(sent.at(-1)!.text.body, /12025550102/)
  assert.match(await say(bid, second), /مكرر/)
  await say('إلغاء الطلب')
  assert.match(await say(start, second), /مغلق/)
  assert.equal((await mf.dispatchFetch(link)).status, 404)
  assert.equal(prompts.length, 0)
})
test('registered shop can reply available and submit a scoped price from chat', async (t) => {
  const { sent, post, mf, prompts } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  async function say(text: string, from = first, count = 1) {
    const n = sent.length
    await post([msg(from, 'direct' + ++seq, text)])
    await waitForCount(sent, n + count)
    return sent.at(-1)!.text.body
  }
  const link = (await say('سجلني كمزود', second)).match(/https:\/\/\S+/)![0]
  const entry = {
    name: 'ورشة اختبار',
    service: 'صيانة مكيفات',
    city: 'الرياض',
    agree: 'yes',
    contact: 'yes',
  }
  const res = await mf.dispatchFetch(link, {
    method: 'POST',
    headers: { origin: liveTasks.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(entry).toString(),
  })
  assert.equal(res.status, 201)
  await say('اجمع لي عروض لصيانة مكيف بالرياض')
  await say('أرسل لهم', first, 2)
  const review = await say('متاح', second)
  assert.match(review, /مكيف/)
  const cmd = review.match(/عرض [a-f0-9]{8}/)![0]
  const bid = cmd + ' | كشف ٧٥ ريال | بعد ٢٠ دقيقة | تواصل'
  assert.match(await say(bid), /مغلق/)
  assert.match(await say(bid, second), /وصل عرضك/)
  await waitForCount(sent, seq + 2)
  assert.match(sent.at(-1)!.text.body, /كشف فقط.*75 SAR/)
  assert.match(sent.at(-1)!.text.body, /wa.me\/12025550102/)
  assert.equal(prompts.length, 0)
})

test(
  'voice pilot calls only after double opt-in, only once, then compares the confirmed price',
  { skip: !process.env.CHECK_TIMER },
  async (t) => {
    const calls: unknown[] = []
    const { sent, post, mf } = await harness(
      t,
      {
        ...liveTasks,
        PARTNER_NETWORK: 'on',
        PARTNER_WHATSAPP_OUTREACH: 'on',
        VOICE_MODE: 'pilot',
        VOICE_RECIPIENTS: second,
        VAPI_PRIVATE_KEY: 'fixture',
        VAPI_ASSISTANT_ID: 'assistant',
        VAPI_PHONE_NUMBER_ID: 'line',
        VAPI_OUTPUT_ID: 'bid',
      },
      async (url, req) => {
        if (url.pathname === '/call') {
          calls.push(await req.json())
          return Response.json({ id: 'test-call-123' })
        }
        assert.equal(url.pathname, '/call/test-call-123')
        return Response.json({
          id: 'test-call-123',
          assistantId: 'assistant',
          status: 'ended',
          artifact: {
            structuredOutputs: {
              bid: {
                result: {
                  confirmed: true,
                  price: 180,
                  currency: 'SAR',
                  kind: 'total',
                  slot: 'بعد ساعتين',
                },
              },
            },
          },
        })
      },
    )
    let seq = 0
    async function say(text: string, from = first, count = 1) {
      const n = sent.length
      await post([msg(from, 'voice' + ++seq, text)])
      await waitForCount(sent, n + count)
      return sent.at(-1)!.text.body
    }
    const link = (await say('سجلني كمزود', second)).match(/https:\/\/\S+/)![0]
    const entry = { name: 'ورشة اختبار', service: 'صيانة مكيفات', city: 'الرياض', agree: 'yes' }
    const res = await mf.dispatchFetch(link, {
      method: 'POST',
      headers: { origin: liveTasks.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(entry).toString(),
    })
    assert.equal(res.status, 201)
    await say('اجمع لي عروض لصيانة مكيف بالرياض، ميزانيتي ٥٠٠ ريال سعودي')
    await say('أرسل لهم', first, 2)
    const review = await say('متاح', second)
    const cmd = review.match(/اتصل بي [a-f0-9]{8}/)![0]
    assert.match(await say(cmd, second), /سمحت/)
    assert.match(await say(cmd.replace('اتصل بي', 'ألغ الاتصال'), second), /ألغيت/)
    assert.match(await say('اتصل رقم ١'), /أكد الاتصال/)
    assert.equal(calls.length, 0)
    assert.match(await say(cmd, second), /سمحت/)
    assert.match(await say('أكد الاتصال رقم ١'), /قبلت خدمة الصوت/)
    assert.equal(calls.length, 1)
    assert.match(JSON.stringify(calls), /12025550102/)
    assert.doesNotMatch(JSON.stringify(calls), /12025550101|٥٠٠|500|\/q\//)
    await say('أكد الاتصال رقم ١')
    assert.equal(calls.length, 1)
    const n = sent.length
    for (let i = 0; i < 45 && sent.length === n; i++) await pause(500)
    assert.equal(sent.at(-1)!.to, first)
    assert.match(sent.at(-1)!.text.body, /180 SAR/)
  },
)

test('partner portal verifies the sending chat, preserves profile across pauses and supports deletion', async (t) => {
  const { sent, post, mf, prompts } = await harness(t, {
    ...liveTasks,
    PARTNER_NETWORK: 'on',
    PARTNER_WHATSAPP_OUTREACH: 'on',
  })
  let seq = 0
  async function say(text: string, from = second) {
    const n = sent.length
    await post([msg(from, 'access' + ++seq, text)])
    await waitForCount(sent, n + 1)
    return sent.at(-1)!.text.body
  }
  const site = 'https://tawallaha.com'
  const endpoint = liveTasks.TASKS_ORIGIN + '/partners/access'
  const submit = (target: string, fields: Record<string, string>, origin = liveTasks.TASKS_ORIGIN) =>
    mf.dispatchFetch(target, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const entry = {
    mode: 'join',
    name: 'ورشة النور',
    city: 'الرياض',
    service: 'صيانة مكيفات',
    email: 'Name@example.org',
    phone: '+' + second,
    save: 'yes',
  }
  const login = { mode: 'login', email: 'name@example.org', phone: second }
  async function open(fields: Record<string, string>) {
    const r = await submit(endpoint, fields, site)
    assert.equal(r.status, 200)
    const html = await r.text()
    assert.doesNotMatch(html, /example.org|12025550102/i)
    return new URL(html.match(/https:\/\/wa.me\/966530999475\?text=[^"]+/)![0]).searchParams.get('text')!
  }
  const privateLink = (s: string) => s.match(/https:\/\/pilot.example\/partner\/\S+/)![0]
  assert.equal((await submit(endpoint, entry, 'https://untrusted.example')).status, 403)
  assert.equal((await submit(endpoint, { ...entry, save: 'no' }, site)).status, 400)
  assert.equal((await submit(endpoint, { ...entry, email: 'bad' }, site)).status, 400)
  const code = await open(entry)
  assert.match(await say(code, first), /ما قدرت/)
  const link = privateLink(await say(code))
  assert.match(await say(code), /ما قدرت/)
  assert.match(await (await mf.dispatchFetch(link)).text(), /ورشة النور/)
  const active = { ...entry, action: 'activate', agree: 'yes' }
  assert.equal((await submit(link, active)).status, 201)
  assert.equal((await submit(link, active)).status, 404)
  assert.match(await say(await open({ ...login, email: 'bad@example.org' })), /ما قدرت/)
  assert.match(await say(await open({ ...login, phone: first }), first), /ما قدرت/)
  const dashboard = privateLink(await say(await open(login)))
  const html = await (await mf.dispatchFetch(dashboard)).text()
  assert.match(html, /مفعّل حاليًا/)
  assert.doesNotMatch(html, /name@example.org|12025550102/)
  assert.match(await (await submit(dashboard, { action: 'pause' })).text(), /أوقفت/)
  assert.equal((await mf.dispatchFetch(dashboard)).status, 404)
  const again = privateLink(await say(await open(login)))
  assert.match(await (await mf.dispatchFetch(again)).text(), /متوقف حاليًا/)
  assert.equal((await submit(again, { action: 'delete' })).status, 400)
  assert.match(await (await submit(again, { action: 'delete', confirm: 'yes' })).text(), /حذفت/)
  assert.match(await say(await open(login)), /ما قدرت/)
  assert.equal(prompts.length, 0)
})

test('definite 429 retries only the prepared reply and preserves a single history pair', async (t) => {
  const { sent, prompts, post } = await harness(t, liveTasks, undefined, (n) =>
    n === 1 ? new Response(null, { status: 429 }) : undefined,
  )
  const original = msg(first, 'rate', 'أبي شقة')
  await post([original])
  await waitForCount(sent, 1)
  await post([original, msg(first, 'follow', 'ثلاثين ألف')])
  for (let i = 0; i < 95 && sent.length < 3; i++) await pause(100)
  assert.equal(sent.length, 3)
  assert.deepEqual(sent[0], sent[1])
  assert.deepEqual(prompts, [['أبي شقة'], ['أبي شقة', 'وش الميزانية؟', 'ثلاثين ألف']])
})
test('ambiguous sends remain unconfirmed, signed reports are isolated and never trigger a second send', async (t) => {
  const { post, sent, receipt, prompts } = await harness(t, liveTasks, undefined, (n) =>
    n === 1 ? new Response('bad acknowledgement') : undefined,
  )
  const a = msg(first, 'lost', 'أبي مكتب')
  await post([a])
  await waitForCount(sent, 1)
  await post([a, msg(first, 'status', 'حالة الرد')])
  await waitForCount(sent, 2)
  assert.match(sent[1].text.body, /ما تأكد إرسال/)
  await receipt(second, 2, 'delivered')
  await receipt(first, 2, 'failed')
  await post([msg(first, 'status2', 'حالة الرد')])
  await waitForCount(sent, 3)
  assert.match(sent[2].text.body, /تعذّر توصيل/)
  await receipt(first, 3, 'read')
  await receipt(first, 3, 'sent')
  await post([msg(first, 'status3', 'حالة الرد')])
  await waitForCount(sent, 4)
  assert.match(sent[3].text.body, /أكّد وصول/)
  assert.equal(prompts.length, 1)
})
test('burst across 50 senders with duplicate webhooks generates only one response each', async (t) => {
  const { post, sent } = await harness(t, {
    ...liveTasks,
    AUDIENCE: 'public',
    PUBLIC_FROM: new Date(Date.now() - 60000).toISOString(),
  })
  const clients = Array.from({ length: 50 }, (_, i) => String(12025550100 + i))
  await Promise.all(
    clients.map(async (n, i) => {
      const a = msg(n, 'burst-' + i, 'السلام عليكم')
      const codes = await Promise.all([post([a]), post([a])])
      assert.deepEqual(
        codes.map((r) => r.status),
        [200, 200],
      )
    }),
  )
  await waitForCount(sent, clients.length)
  await pause(350)
  assert.deepEqual(sent.map((x) => x.to).sort(), clients)
})

test('intelligence flag keeps one send path, duplicate safety and per-customer tasks', async (t) => {
  const { post, sent, prompts } = await harness(t, { ...settings, INTELLIGENCE: 'on' })
  const a = msg(first, 'wamid.a', 'أبي شقة')
  await post([a, a])
  await post([a])
  await waitForCount(sent, 1)
  await post([msg(second, 'wamid.b', 'أبي سيارة')])
  await waitForCount(sent, 2)
  await post([msg(first, 'wamid.c', 'بالرياض')])
  await waitForCount(sent, 3)
  assert.deepEqual(prompts, [['أبي شقة'], ['أبي سيارة'], ['بالرياض', 'أبي شقة']])
  await post([msg(first, 'wamid.d', 'طلب جديد'), msg(first, 'wamid.e', 'أبي مكتب')])
  await waitForCount(sent, 5)
  assert.deepEqual(prompts.at(-1), ['أبي مكتب'])
  assert.deepEqual(
    sent.map((x) => x.to),
    [first, second, first, first, first],
  )
})

test('through the Worker, changing or cancelling one request keeps the other intact', async (t) => {
  const seen: { id: string; goal: string; constraints: Record<string, string> }[][] = []
  const { post, sent } = await harness(t, { ...settings, INTELLIGENCE: 'on' }, undefined, undefined, {
    understand(message, tasks) {
      seen.push(tasks)
      if (message === 'طلبين: شقة بالرياض وفني مكيف اليوم')
        return [
          { op: 'create', ref: 'a', goal: 'شقة', constraints: { city: 'الرياض' } },
          { op: 'create', ref: 'b', goal: 'فني مكيف', constraints: { time: 'اليوم' } },
        ]
      if (message === 'عدل ميزانية الأول ٤٠ ألف')
        return [{ op: 'update', taskId: tasks[0].id, constraints: { budget: '40000' } }]
      if (message === 'الغ الأول') return [{ op: 'cancel', taskId: tasks[0].id }]
      return []
    },
  })
  for (const [i, message] of [
    'طلبين: شقة بالرياض وفني مكيف اليوم',
    'عدل ميزانية الأول ٤٠ ألف',
    'الغ الأول',
    'وش الباقي',
  ].entries()) {
    await post([msg(first, 'wamid.' + i, message)])
    await waitForCount(sent, i + 1)
  }
  const [, created, changed, left] = seen
  assert.equal(created.length, 2)
  assert.deepEqual(changed[0].constraints, { city: 'الرياض', budget: '40000' })
  assert.deepEqual(changed[1], created[1])
  assert.deepEqual(left, [created[1]])
})

test('through the Worker, a failed cancellation changes nothing and says so', async (t) => {
  const seen: string[][] = []
  const { post, sent } = await harness(t, { ...settings, INTELLIGENCE: 'on' }, undefined, undefined, {
    understand(message, tasks) {
      seen.push(tasks.map((task) => task.goal))
      if (message === 'طلبين')
        return [
          { op: 'create', ref: 'a', goal: 'شقة', constraints: {} },
          { op: 'create', ref: 'b', goal: 'فني مكيف', constraints: {} },
        ]
      // Invalid output makes the module fail for this message.
      return message === 'الغ الفني' ? [{ op: 'broken' }] : []
    },
  })
  for (const [i, message] of ['طلبين', 'الغ الفني', 'وش الباقي'].entries()) {
    await post([msg(first, 'wamid.' + i, message)])
    await waitForCount(sent, i + 1)
  }
  assert.match(JSON.stringify(sent[1]), /ما غيّرت شي/)
  assert.deepEqual(seen.at(-1), ['شقة', 'فني مكيف'])
})

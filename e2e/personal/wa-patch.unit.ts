/**
 * يطبق docs/portals/personal/wa-link.patch على نسخة مؤقتة من الخادم، ويشغل خادم واتساب الناتج
 * محليًا (workerd ومحادثة حقيقية) أمام خادم التطبيق الحقيقي. لا يعدل ملفات واتساب ولا يرسل شيئًا:
 * Meta وOpenAI يُعترضان عند خروجهما من الـworker.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { after, before, describe, test, type TestContext } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { linkStartSchema, linkStatusSchema } from '../../shared/contracts/personal'
import { defaults, server, type Server } from './api.harness'

const root = fileURLToPath(new URL('../..', import.meta.url))
const first = '12025550101'
const second = '12025550102'
const SECRET = 'test-link-secret'
const APP_SECRET = 'fixture-sign'
const LINK_URL = 'https://tawallaha.com/api/personal/internal/whatsapp/verify'
const CODE = 'TW-ABCDEFGH'

const settings: Record<string, string> = {
  WABA_ID: '11',
  PHONE_ID: '22',
  META_APP_SECRET: APP_SECRET,
  WA_VERIFY_TOKEN: 'fixture-verify',
  WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai',
  GRAPH_VERSION: 'v24.0',
  OPENAI_MODEL: 'test',
  PILOT: 'on',
  PILOT_SENDERS: first + ',' + second,
  PERSONAL_LINK_URL: LINK_URL,
  WA_LINK_SECRET: SECRET,
}

let script = ''
let copy = ''
before(async () => {
  copy = mkdtempSync(join(tmpdir(), 'wa-patch-'))
  for (const name of ['server', 'shared', 'package.json', 'tsconfig.json'])
    cpSync(join(root, name), join(copy, name), { recursive: true })
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'))
  execFileSync('git', ['apply', join(root, 'docs/portals/personal/wa-link.patch')], { cwd: copy })
  const { outputFiles } = await build({
    entryPoints: [join(copy, 'server/wa/worker.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    logLevel: 'silent',
  })
  script = outputFiles[0].text
})
after(() => rmSync(copy, { recursive: true, force: true }))

type Down = 'timeout' | 'network' | Response
type Options = {
  /** ما يحدث بدل خادم التطبيق. */
  link?: () => Down
  personal?: Server
  bindings?: Record<string, string>
  graphDown?: (body: string) => boolean
}

async function whatsapp(t: TestContext, options: Options = {}) {
  const sent: { to: string; text: string }[] = []
  const model: string[] = []
  const linkCalls: string[] = []
  const elsewhere: string[] = []
  let logs = ''
  const mf = new Miniflare({
    script,
    modules: true,
    compatibilityDate: '2025-12-01',
    durableObjects: { CHATS: { className: 'PilotChat', useSQLite: true } },
    bindings: options.bindings ?? settings,
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      stdout.on('data', (d: Buffer) => (logs += String(d)))
      stderr.on('data', (d: Buffer) => (logs += String(d)))
    },
    outboundService: async (req: any) => {
      const url = new URL(req.url)
      if (url.href === LINK_URL) {
        const body = await req.text()
        linkCalls.push(body)
        if (options.link) {
          const down = options.link()
          if (down === 'network') throw new Error('unreachable')
          if (down === 'timeout') await pause(9000)
          return down === 'timeout' ? new Response('{}') : down
        }
        const answer = await options.personal!.mf.dispatchFetch(LINK_URL, {
          method: 'POST',
          headers: { 'x-tawallaha-signature': req.headers.get('x-tawallaha-signature') },
          body,
        })
        return new Response(await answer.text(), { status: answer.status })
      }
      if (url.hostname === 'api.openai.com') {
        const raw = await req.text()
        model.push(raw)
        const input = JSON.parse(raw).input
        const route = { role: 'clarify', language: 'ar', reply: 'وش المدينة؟', publicQuery: '' }
        const answer =
          typeof input === 'string'
            ? {
                language: 'ar',
                dialect: null,
                intent: 'request',
                goal: 'طلب',
                extracted: {},
                missing: [],
                confidence: 0.9,
                taskOps: [{ op: 'create', ref: 'a', goal: 'طلب', constraints: {} }],
                nextStep: 'ask',
                reply: route.reply,
                actions: [],
                claims: [],
                route,
              }
            : route
        return Response.json({
          status: 'completed',
          output: [
            { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] },
          ],
        })
      }
      if (url.href === 'https://graph.facebook.com/v24.0/22/messages') {
        const body = (await req.json()) as { to: string; text: { body: string } }
        if (options.graphDown?.(body.text.body)) return new Response('{}', { status: 500 })
        sent.push({ to: body.to, text: body.text.body })
        return Response.json({ messages: [{ id: 'wamid.out.' + sent.length }] })
      }
      elsewhere.push(url.href)
      throw new Error('Unexpected external request')
    },
  })
  t.after(() => mf.dispose())
  const deliver = (body: string) =>
    mf.dispatchFetch('https://pilot.example/webhook', {
      method: 'POST',
      headers: {
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', APP_SECRET).update(body).digest('hex'),
        'Content-Type': 'application/json',
      },
      body,
    })
  const to = (number: string) => sent.filter((s) => s.to === number).map((s) => s.text)
  const wait = async (ok: () => boolean) => {
    for (let i = 0; i < 160 && !ok(); i++) await pause(50)
    assert.ok(ok(), 'timeout: ' + JSON.stringify(sent))
  }
  /** لا رمز في النموذج ولا سياقه ولا السجلات، ولا رقم المرسل في السجلات. */
  const isolated = (code = CODE) => {
    assert.deepEqual(elsewhere, [])
    const needle = new RegExp(code, 'i')
    assert.doesNotMatch(model.join('\n'), needle)
    assert.doesNotMatch(logs, needle)
    assert.doesNotMatch(logs, new RegExp(first))
  }
  return { sent, model, linkCalls, deliver, to, wait, isolated, logs: () => logs }
}

let serial = 0
const msg = (from: string, body: string, extra: object = {}) => ({
  from,
  id: 'wamid.in.' + ++serial,
  type: 'text',
  text: { body },
  timestamp: Math.floor(Date.now() / 1000),
  ...extra,
})
const webhook = (...messages: unknown[]) =>
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '11',
        changes: [{ field: 'messages', value: { metadata: { phone_number_id: '22' }, messages } }],
      },
    ],
  })

/** رد آمن: بلا رمز، ولا يقول إن الربط تم أو فشل قطعًا. */
function safeWarning(text: string) {
  assert.match(text, /تعذر تأكيد الربط/)
  assert.match(text, /could not confirm/i)
  assert.doesNotMatch(text, /TW-|تم الربط|Linked\./)
}

const failures: [string, () => Down][] = [
  ['503', () => new Response('down', { status: 503 })],
  ['403 توقيع', () => new Response('{}', { status: 403 })],
  ['404 غير مضبوط', () => new Response('{}', { status: 404 })],
  ['تحويل', () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } })],
  ['تعذر الاتصال', () => 'network'],
  ['JSON تالف', () => new Response('{"handled":true,"reply":"نعم ' + CODE, { status: 200 })],
  ['HTML', () => new Response('<html>' + CODE + '</html>')],
  ['null', () => new Response('null')],
  ['handled: false', () => Response.json({ handled: false })],
  ['رد فارغ', () => Response.json({ handled: true, reply: '  ' })],
  ['مهلة', () => 'timeout'],
]

describe('رقعة ربط واتساب عند تعذر خادم التطبيق', () => {
  for (const [name, link] of failures)
    test(name, { timeout: 30_000 }, async (t) => {
      const wa = await whatsapp(t, { link })
      const response = await wa.deliver(webhook(msg(first, 'نعم ' + CODE), msg(second, 'أبي دهان')))
      assert.equal(response.status, 200)
      // بقية الدفعة تعمل.
      await wa.wait(() => wa.to(second).length === 1 && wa.to(first).length === 1)
      safeWarning(wa.to(first)[0])
      assert.equal(wa.to(second)[0], 'وش المدينة؟')
      // السجل يلتقط فعلًا، وفيه علامة ثابتة فقط.
      await wa.wait(() => wa.logs().includes('wa_personal_link_unconfirmed'))
      // ولا يدخل الرمز سياق المحادثة اللاحق.
      await wa.deliver(webhook(msg(first, 'أبي سباك')))
      await wa.wait(() => wa.to(first).length === 2)
      assert.ok(wa.model.some((m) => m.includes('أبي سباك')))
      wa.isolated()
    })

  test('إعادة تسليم الرسالة نفسها لا تكرر التنبيه', async (t) => {
    const wa = await whatsapp(t, { link: () => new Response('', { status: 503 }) })
    const body = webhook(msg(first, CODE))
    assert.equal((await wa.deliver(body)).status, 200)
    assert.equal((await wa.deliver(body)).status, 200)
    assert.equal(wa.to(first).length, 1)
    wa.isolated()
  })

  test('تعذر إرسال التنبيه نفسه لا يعطل الدفعة ولا يمرر الرمز', async (t) => {
    const wa = await whatsapp(t, {
      link: () => new Response('', { status: 503 }),
      graphDown: (text) => /تعذر تأكيد/.test(text),
    })
    const response = await wa.deliver(webhook(msg(first, CODE), msg(second, 'أبي دهان')))
    assert.equal(response.status, 200)
    await wa.wait(() => wa.to(second).length === 1)
    wa.isolated()
  })

  const { PERSONAL_LINK_URL: _, ...noUrl } = settings
  const { WA_LINK_SECRET: __, ...noSecret } = settings
  const { WA_LINK_SECRET: ___, ...neither } = noUrl
  for (const [name, bindings] of Object.entries({
    'بلا رابط': noUrl,
    'بلا سر': noSecret,
    'بلا كليهما': neither,
  }))
    test('ضبط ناقص (' + name + '): يعزل ولا يدعي', async (t) => {
      const wa = await whatsapp(t, { bindings })
      assert.equal((await wa.deliver(webhook(msg(first, CODE)))).status, 200)
      safeWarning(wa.to(first)[0])
      assert.equal(wa.linkCalls.length, 0)
      wa.isolated()
    })

  test('رمز في تعليق صورة لا يدخل المحادثة', async (t) => {
    const wa = await whatsapp(t, { link: () => new Response('', { status: 503 }) })
    const photo = msg(first, '', { type: 'image', image: { id: '123', caption: 'هذا ' + CODE } })
    assert.equal((await wa.deliver(webhook(photo))).status, 200)
    await pause(500)
    safeWarning(wa.to(first)[0])
    assert.equal(wa.to(first).length, 1)
    wa.isolated()
  })

  test('بلا ضبط: النص العادي كما كان', async (t) => {
    const wa = await whatsapp(t, { bindings: neither })
    await wa.deliver(webhook(msg(first, 'أبي دهان')))
    await wa.wait(() => wa.to(first).length === 1)
    assert.equal(wa.linkCalls.length, 0)
  })
})

describe('رقعة ربط واتساب مع خادم التطبيق الحقيقي', () => {
  let personal: Server
  before(async () => {
    personal = await server({ ...defaults, WA_LINK_SECRET: SECRET, WA_NUMBER: '966500000000' })
  })
  after(() => personal.stop())

  test('تأكيد صحيح مرة واحدة، وإعادة التسليم لا تكرر الرد ولا تناقضه', async (t) => {
    const wa = await whatsapp(t, { personal })
    const app = personal.client()
    const link = linkStartSchema.parse((await app.post('/link', { phone: '+' + first })).json)
    const state = async () => linkStatusSchema.parse((await app.get('/link/' + link.linkId)).json).state

    const bare = webhook(msg(first, link.code))
    await wa.deliver(bare)
    await wa.deliver(bare)
    assert.equal(wa.to(first).length, 1)
    assert.match(wa.to(first)[0], new RegExp('نعم ' + link.code))

    const yes = webhook(msg(first, 'نعم ' + link.code))
    await wa.deliver(yes)
    await wa.deliver(yes)
    assert.equal(wa.to(first).length, 2)
    assert.match(wa.to(first)[1], /تم تأكيد الرقم/)
    assert.equal(await state(), 'verified')
    wa.isolated(link.code)
  })

  test('النص العادي يصل المحادثة كالمعتاد دون استدعاء الربط', async (t) => {
    const wa = await whatsapp(t, { personal })
    await wa.deliver(webhook(msg(first, 'أبي دهان twelve')))
    await wa.wait(() => wa.to(first).length === 1)
    assert.equal(wa.to(first)[0], 'وش المدينة؟')
    assert.equal(wa.linkCalls.length, 0)
    assert.ok(wa.model.some((m) => m.includes('أبي دهان')))
  })
})

/** فحص ما قبل الترويج للإنتاج: أمام الخادم الحقيقي محليًا، وأمام ردود معيبة. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promotionProblems } from './promote-check.mjs'
import { defaults, ORIGIN, server } from './api.harness'

const root = fileURLToPath(new URL('../..', import.meta.url))
const PRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0'))
  .join(':')
  .toUpperCase()
const OTHER = PRINT.replace(/^00/, 'FF')

const link = (
  over: Record<string, unknown> = {},
  relation = 'delegate_permission/common.handle_all_urls',
) => [
  {
    relation: [relation],
    target: {
      namespace: 'android_app',
      package_name: 'com.tawallaha.personal',
      sha256_cert_fingerprints: [PRINT],
      ...over,
    },
  },
]
const HEALTH = { ok: true, email: true, ai: true, whatsapp: false, providers: false }
const reply = (body: unknown, status = 200, type = 'application/json; charset=utf-8') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': type },
  })

/** خادم مزيف: رد لكل من المسارين. */
const fake =
  (health: () => Response = () => reply(HEALTH), links: () => Response = () => reply(link())) =>
  async (url: string, init?: RequestInit) => {
    // أندرويد لا يتبع تحويلًا عند قراءة assetlinks.
    assert.equal(init?.redirect, 'manual')
    if (url === ORIGIN + '/api/personal/health') return health()
    if (url === ORIGIN + '/.well-known/assetlinks.json') return links()
    throw new Error('unexpected ' + url)
  }

const check = (options: Partial<Parameters<typeof promotionProblems>[0]> = {}) =>
  promotionProblems({ base: ORIGIN, fingerprint: PRINT, fetch: fake(), ...options })

const fails = async (options: Parameters<typeof check>[0], pattern: RegExp) => {
  const problems = await check(options)
  assert.ok(
    problems.some((p) => pattern.test(p)),
    JSON.stringify(problems),
  )
}

describe('الخادم الحقيقي محليًا', () => {
  const against = async (env: Record<string, string>) => {
    const srv = await server(env)
    try {
      return await check({
        fetch: async (url: string, init?: RequestInit) =>
          (await srv.mf.dispatchFetch(url, init as never)) as unknown as Response,
      })
    } finally {
      await srv.stop()
    }
  }

  test('مكتمل الأسرار والبصمة: يمر', async () => {
    assert.deepEqual(await against({ ...defaults, PLAY_CERT_SHA256: PRINT }), [])
  })

  test('حالة الإنتاج الآن (بلا أسرار ولا بصمة): يوقف للبريد والذكاء وassetlinks', async () => {
    const problems = await against({})
    assert.equal(problems.length, 3, JSON.stringify(problems))
    assert.match(problems[0], /health\.email/)
    assert.match(problems[1], /health\.ai/)
    assert.match(problems[2], /assetlinks.*404/)
  })

  test('بصمة أخرى منشورة: يوقف', async () => {
    const problems = await against({ ...defaults, PLAY_CERT_SHA256: OTHER })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /البصمة/)
  })
})

test('health: كل ما لا يثبت الجاهزية يوقف', async () => {
  const cases: [() => Response, RegExp][] = [
    [() => reply({ ...HEALTH, ok: false }), /health\.ok/],
    [() => reply({ ...HEALTH, email: 'true' }), /health\.email/],
    [() => reply({ ok: true, email: true }), /health\.ai/],
    [() => reply('<html>', 200, 'text/html'), /health/],
    [() => reply(HEALTH, 500), /health.*500/],
    [() => reply('null'), /health/],
    [
      () => {
        throw new Error('offline')
      },
      /health.*offline/,
    ],
  ]
  for (const [health, pattern] of cases) await fails({ fetch: fake(health) }, pattern)
})

test('المزايا الإضافية تُطلب بالاسم، ولا تُسقط البريد والذكاء', async () => {
  assert.deepEqual(await check(), [])
  await fails({ also: ['whatsapp'] }, /health\.whatsapp/)
  await fails({ also: [], fetch: fake(() => reply({ ...HEALTH, email: false })) }, /health\.email/)
})

test('assetlinks: الحزمة والعلاقة والنوع والحالة كلها لازمة', async () => {
  const cases: [() => Response, RegExp][] = [
    [() => reply(link({ package_name: 'com.other' })), /com\.tawallaha\.personal/],
    [() => reply(link({ namespace: 'web' })), /com\.tawallaha\.personal/],
    [() => reply(link({}, 'delegate_permission/common.get_login_creds')), /com\.tawallaha\.personal/],
    [() => reply(link({ sha256_cert_fingerprints: [OTHER] })), /البصمة/],
    [() => reply({}), /assetlinks/],
    [() => reply([null]), /assetlinks/],
    [() => reply(link(), 200, 'text/plain'), /assetlinks.*json/i],
    [() => new Response(null, { status: 301, headers: { location: '/x' } }), /assetlinks.*301/],
  ]
  for (const [links, pattern] of cases) await fails({ fetch: fake(undefined, links) }, pattern)
})

test('بصمة Play: غيابها أو شكلها الخاطئ يوقف، وحالة الأحرف لا تهم', async () => {
  for (const fingerprint of [undefined, '', '  ', 'AA:BB', PRINT + ',xx'])
    await fails({ fingerprint }, /PLAY_CERT_SHA256/)
  assert.deepEqual(await check({ fingerprint: ` ${PRINT.toLowerCase()} ` }), [])
  // أكثر من بصمة: كلها يجب أن تكون منشورة.
  await fails({ fingerprint: `${PRINT},${OTHER}` }, /البصمة/)
})

test('لا يفحص عنوانًا غير مشفر', async () => {
  await fails({ base: 'http://tawallaha.com' }, /https/)
})

test('السطر البرمجي: رمز الخروج 1 مع الأسباب، و0 عند المطابقة', async () => {
  let ready = false
  const http = createServer((req, res) => {
    const health = req.url === '/api/personal/health'
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(health ? { ...HEALTH, email: ready } : link()))
  })
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const base = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
  const run = () =>
    new Promise<{ code: number; out: string }>((done) =>
      execFile(
        process.execPath,
        [join(root, 'e2e/personal/promote-check.mjs'), base],
        { env: { PATH: process.env.PATH, PLAY_CERT_SHA256: PRINT } },
        (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
      ),
    )
  try {
    const stopped = await run()
    assert.equal(stopped.code, 1)
    assert.match(stopped.out, /health\.email/)
    ready = true
    assert.equal((await run()).code, 0)
  } finally {
    http.close()
  }
})

test('الفحص للترويج وحده: فرع android-promote، ولا يمس بناء المسودة', () => {
  const read = (name: string) => readFileSync(join(root, '.github/workflows', name), 'utf8')
  const gate = read('personal-android-promote.yml')
  const triggers = /^on:\n([\s\S]*?)^\S/m.exec(gate)![1]
  assert.deepEqual(
    [...triggers.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]),
    ['push'],
  )
  assert.match(triggers, /'android-promote\/\*\*'/)
  assert.match(gate, /contents: read/)
  assert.match(gate, /node e2e\/personal\/promote-check\.mjs https:\/\/tawallaha\.com\n/)
  assert.match(gate, /PLAY_CERT_SHA256: \$\{\{ vars\.PLAY_CERT_SHA256 \}\}/)
  assert.doesNotMatch(gate, /secrets\.|continue-on-error/)
  assert.doesNotMatch(read('personal-android-bundle.yml'), /promote/)
})

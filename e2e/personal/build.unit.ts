/** بناء الإنتاج حقيقي البيانات فقط، والمحاكي في بناء اختبار صريح. يبني فعلًا بأداة Vite. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const configFile = fileURLToPath(new URL('../../src/portals/personal/vite.config.ts', import.meta.url))

/** علامات لا توجد إلا في المحاكي ونصوصه. */
const SIMULATOR = [
  'demo:state',
  'demo:session',
  'demo:email',
  'demo-account',
  'demo-email-',
  'مزود تجريبي',
  'Sample provider',
  'simulateVerification',
  'seedExamples',
  'Simulate:',
  'محاكاة',
  'نسخة تجريبية',
  'Demo:',
  'tawallaha-personal-sim',
]

async function built(mode: string) {
  const outDir = mkdtempSync(join(tmpdir(), 'tw-build-'))
  delete process.env.VITE_PERSONAL_API
  await build({ configFile, mode, logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  const files = (readdirSync(outDir, { recursive: true }) as string[]).filter((f) =>
    /\.(js|html|css|json|webmanifest)$/.test(f),
  )
  const text = files.map((f) => readFileSync(join(outDir, f), 'utf8')).join('\n')
  const worker = {} as { __FILES__: string[]; __LAZY__: string[] }
  new Function('self', readFileSync(join(outDir, 'precache.js'), 'utf8'))(worker)
  const listed = worker.__FILES__
  const cached = listed
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(join(outDir, f), 'utf8'))
    .join('\n')
  const missing = [...listed, ...worker.__LAZY__].filter((f) => !existsSync(join(outDir, f)))
  rmSync(outDir, { recursive: true, force: true })
  return { text, cached, missing }
}

test('بناء الإنتاج دون متغير بيئة: الخادم الحقيقي، ولا أثر للمحاكي في الحزمة أو تخزينها', async () => {
  const { text, cached, missing } = await built('production')
  assert.ok(text.includes('/api/personal'), 'العنوان الافتراضي غير موجود')
  assert.deepEqual(
    SIMULATOR.filter((mark) => text.includes(mark)),
    [],
  )
  assert.deepEqual(
    SIMULATOR.filter((mark) => cached.includes(mark)),
    [],
  )
  assert.deepEqual(missing, [])
})

test('المحاكي يُبنى فقط بنمط الاختبار الصريح، بقاعدة تخزين مستقلة', async () => {
  const { text, missing } = await built('simulator')
  // يضمن أن العلامات أعلاه تكشف المحاكي فعلًا.
  assert.deepEqual(
    SIMULATOR.filter((mark) => !text.includes(mark)),
    [],
  )
  assert.deepEqual(missing, [])
})

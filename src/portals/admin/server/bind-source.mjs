// Writes a copy of the console's deploy settings that also connects it to a reader of records
// (docs/portals/admin/LIVE_SOURCE.md). It only writes that file: nothing is deployed, asked or changed elsewhere,
// and the reader's name and what it serves are always given by whoever runs it.
//   node src/portals/admin/server/bind-source.mjs --service <Worker name> --serves requests,users --out <new file>
//     [--base <console settings>, wrangler.admin.routes.jsonc at the repository root unless given]
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parseJsonc } from './test/staging-rules.mjs'

/** As SERVED in binding.ts; a test holds the two together. */
const SERVED = ['requests', 'users', 'partners', 'requestDetail']
const root = fileURLToPath(new URL('../../../../', import.meta.url))

function refuse(why) {
  console.error('لم يُكتب ملف: ' + why)
  process.exit(1)
}

const { values } = parseArgs({ options: { base: { type: 'string' }, service: { type: 'string' }, serves: { type: 'string' }, out: { type: 'string' } } })
const base = resolve(values.base ?? root + 'wrangler.admin.routes.jsonc')
const { service, serves, out } = values
if (!service || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(service)) refuse('اذكر اسم العامل القارئ كما نُشر: ‎--service (حروف لاتينية صغيرة وأرقام وشرطات).')
const names = [...new Set((serves ?? '').split(',').map((name) => name.trim()).filter(Boolean))]
if (!names.length) refuse(`اذكر ما يقدمه القارئ فعلًا: ‎--serves من ${SERVED.join(',')}.`)
const unknown = names.filter((name) => !SERVED.includes(name))
if (unknown.length) refuse('لا يعرف الخادم هذا المصدر: ' + unknown.join(','))
if (names.includes('requestDetail') && !names.includes('requests')) refuse('requestDetail لا يُعرض دون requests.')
if (!out) refuse('اذكر الملف الجديد: ‎--out.')

const config = parseJsonc(readFileSync(base, 'utf8'))
if (service === config.name) refuse('هذا اسم عامل اللوحة نفسه، لا اسم القارئ.')
if (config.services?.some((entry) => entry.binding === 'ADMIN_SOURCE') || config.vars?.ADMIN_SOURCE_SERVES !== undefined)
  refuse('الملف الأساس يربط مصدرًا من قبل. غيّره هناك أو استعمل أساسًا بلا ربط.')

// The settings' paths are read from the folder of the file that holds them.
const moved = (path) => {
  if (dirname(resolve(out)) === dirname(base)) return path
  const to = relative(dirname(resolve(out)), resolve(dirname(base), path))
  return to.startsWith('.') ? to : './' + to
}
if (config.main) config.main = moved(config.main)
if (config.assets?.directory) config.assets.directory = moved(config.assets.directory)
config.services = [...(config.services ?? []), { binding: 'ADMIN_SOURCE', service, entrypoint: 'AdminRead' }]
config.vars = { ...config.vars, ADMIN_SOURCE_SERVES: names.join(',') }

try {
  writeFileSync(resolve(out), JSON.stringify(config, null, 2) + '\n', { flag: 'wx' })
} catch (error) {
  refuse(error.code === 'EEXIST' ? 'الملف موجود، ولا يُكتب فوقه.' : error.message)
}
console.log(`كُتب ${out} — لم يُنشر شيء.
القارئ: ${service} (المدخل AdminRead) · يقدّم: ${names.join(',')}
قبل النشر: أن يكون القارئ منشورًا في حساب اللوحة نفسه. للرجوع انشر الملف الأساس (${relative(process.cwd(), base) || base}).`)

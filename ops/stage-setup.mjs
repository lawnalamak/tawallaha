// Do not read secret values in this script. Only Wrangler's native masked TTY prompts accept them.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const home = join(homedir(), 'Library/Application Support/Tawallaha/Wrangler')
const config = 'wrangler.tawallaha-stage.jsonc'
const account = '15df3367034fd88059caf04758714436'
const target = 'tawallaha-wa-stage'
const required = ['META_APP_SECRET', 'WA_VERIFY_TOKEN', 'WA_ACCESS_TOKEN', 'OPENAI_API_KEY']
const env = {
  PATH: process.env.PATH,
  TERM: process.env.TERM,
  HOME: home,
  XDG_CONFIG_HOME: join(home, 'config'),
  CLOUDFLARE_ACCOUNT_ID: account,
  WRANGLER_SEND_METRICS: 'false',
}
function assertStage() {
  const c = JSON.parse(readFileSync(join(root, config), 'utf8'))
  if (
    c.name !== target ||
    c.account_id !== account ||
    c.main !== 'server/wa/stage.ts' ||
    c.vars.PILOT !== 'off' ||
    c.workers_dev !== false ||
    c.preview_urls !== false ||
    ['route', 'routes', 'triggers', 'env', 'services'].some((k) => k in c)
  )
    throw Error('Unexpected target')
}
function wrangler(args, interactive = false) {
  assertStage()
  const r = spawnSync(
    join(root, 'node_modules/.bin/wrangler'),
    [...args, '-c', config, '--name', target],
    {
      env,
      cwd: root,
      encoding: 'utf8',
      stdio: interactive ? 'inherit' : 'pipe',
      timeout: interactive ? undefined : 30000,
    },
  )
  if (r.status !== 0) throw Error('تعذّر إكمال العملية في حساب تولاها، تأكد من جلسة Wrangler المستقلة.')
  return r.stdout
}
function missing() {
  const present = JSON.parse(wrangler(['secret', 'list'])).map((x) => x.name)
  return required.filter((k) => !present.includes(k))
}
let keys = missing()
console.log(target, '· تنقصه', keys.length, 'من', required.length, '· فحص أسماء فقط')
if (keys.length) console.log(keys.join('  '))
if (process.argv[2] === '--setup') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('استخدم نافذة طرفية محلية فقط')
  for (const key of keys) {
    if (!missing().includes(key)) continue
    console.log('أدخل قيمة', key, 'لتولاها فقط. للإيقاف اضغط Ctrl+C')
    wrangler(['secret', 'put', key], true)
    if (missing().includes(key)) throw Error('لم يتأكد الحفظ')
  }
  console.log('اكتمل فحص الأسماء. لم يتم تحويل مسار الرسائل.')
}

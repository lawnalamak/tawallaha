/**
 * يُشغَّل قبل ترويج إصدار أندرويد للإنتاج، لا قبل بناء المسودة: بصمة Play لا توجد قبل أول رفع.
 * PLAY_CERT_SHA256=<بصمة توقيع Play> node e2e/personal/promote-check.mjs [https://tawallaha.com]
 * يقرأ عنوانين عامين فقط. `health` يثبت ضبط المزايا لا وصول البريد، فيبقى تجريب الدخول لازمًا.
 */
import { pathToFileURL } from 'node:url'

const PACKAGE = 'com.tawallaha.personal'
/** دخول البريد والرد الآلي: بدونهما لا يعمل إصدار المحادثات. */
const REQUIRED = ['email', 'ai']
const PRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/
const local = (url) => ['127.0.0.1', 'localhost'].includes(url.hostname)

async function read(fetcher, url) {
  const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) })
  if (response.status !== 200) throw new Error('الحالة ' + response.status)
  if (!/^application\/json\b/.test(response.headers.get('content-type') ?? ''))
    throw new Error('النوع ليس application/json')
  return response.json()
}

/** أسباب إيقاف الترويج. قائمة فارغة: يمر. */
export async function promotionProblems({
  base = 'https://tawallaha.com',
  fingerprint,
  also = [],
  fetch: fetcher = fetch,
}) {
  const url = new URL(base)
  if (url.protocol !== 'https:' && !local(url)) return ['العنوان يجب أن يبدأ بـ https: ' + base]
  const problems = []

  try {
    const health = await read(fetcher, url.origin + '/api/personal/health')
    for (const name of new Set(['ok', ...REQUIRED, ...also]))
      if (health?.[name] !== true) problems.push(`health.${name} ليست مفعّلة`)
  } catch (error) {
    problems.push('تعذرت قراءة health: ' + error.message)
  }

  const prints = String(fingerprint ?? '')
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean)
  const usable = prints.length > 0 && prints.every((value) => PRINT.test(value))
  if (!usable) problems.push('PLAY_CERT_SHA256 غير محددة أو ليست بصمة SHA-256')

  try {
    const links = await read(fetcher, url.origin + '/.well-known/assetlinks.json')
    const ours = (Array.isArray(links) ? links : []).filter(
      (s) =>
        s?.relation?.includes('delegate_permission/common.handle_all_urls') &&
        s.target?.namespace === 'android_app' &&
        s.target.package_name === PACKAGE,
    )
    const published = ours.flatMap((s) =>
      (s.target.sha256_cert_fingerprints ?? []).map((value) => String(value).toUpperCase()),
    )
    if (!ours.length) problems.push('assetlinks لا يربط الحزمة ' + PACKAGE)
    else if (usable && !prints.every((value) => published.includes(value)))
      problems.push('assetlinks لا يحمل البصمة المطلوبة من Play')
  } catch (error) {
    problems.push('تعذرت قراءة assetlinks: ' + error.message)
  }
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const also = (process.env.REQUIRE_ALSO ?? '').split(',').filter(Boolean)
  const problems = await promotionProblems({
    base: process.argv[2],
    fingerprint: process.env.PLAY_CERT_SHA256,
    also,
  })
  for (const problem of problems) console.error('✗ ' + problem)
  if (problems.length) {
    console.error('توقف الترويج للإنتاج.')
    process.exit(1)
  }
  console.log('✓ health وassetlinks مطابقان. جرّب الدخول على جهاز قبل الترويج.')
}

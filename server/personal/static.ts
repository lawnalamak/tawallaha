/** ملفات التطبيق تحت /app/ بترويسات حماية، وملف ربط تطبيق أندرويد بالنطاق. */
import { fail, type Env } from './env.js'

export const PACKAGE = 'com.tawallaha.personal'

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // صفحة الخصوصية وبعض العناصر تحمل تنسيقًا مضمنًا.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  // البناء يضمّن ملفات الخط الصغيرة داخل CSS.
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/** لا HSTS هنا: يسري على النطاق كله، وقراره لمالك الموقع. */
const HEADERS = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(self), payment=()',
}

export async function app(env: Env, request: Request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method')
  const url = new URL(request.url)
  // روابط الملفات نسبية، فلا بد من الشرطة الأخيرة.
  if (url.pathname === '/app') {
    url.pathname = '/app/'
    return new Response(null, { status: 308, headers: { location: url.href } })
  }
  const found = await env.ASSETS.fetch(request)
  const headers = new Headers(found.headers)
  for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value)
  // أسماء ملفات assets تحمل بصمة محتواها؛ ما عداها يُراجَع كل مرة ليصل التحديث.
  headers.set(
    'cache-control',
    url.pathname.startsWith('/app/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
  return new Response(found.body, { status: found.status, headers })
}

/** لا يُنشر الملف قبل وجود بصمة صحيحة لشهادة التوقيع. */
export function assetLinks(env: Env) {
  const prints = (env.PLAY_CERT_SHA256 ?? '')
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value))
  if (!prints.length) return fail(404, 'unknown')
  return Response.json(
    [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: PACKAGE, sha256_cert_fingerprints: prints },
      },
    ],
    { headers: { 'cache-control': 'public, max-age=3600' } },
  )
}

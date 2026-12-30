/**
 * فاحص الحزمة والتوقيع الاختياري اللذان يشغّلهما ملف التشغيل السحابي.
 * الملف المرجعي ناتج دمج حقيقي (`gradle :app:processReleaseMainManifest` دون SDK).
 * التوقيع هنا بمفتاح مؤقت يُنشأ للاختبار على ملف وهمي ثم يُحذف؛ لا يوقَّع التطبيق.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('../..', import.meta.url))
const merged = readFileSync(join(here, 'fixtures/merged-release-manifest.xml'), 'utf8')

function scratch<T>(run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'tw-bundle-'))
  try {
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** ملف zip وهمي بنفس موضع manifest داخل AAB. */
function fakeAab(dir: string, manifestBytes: string) {
  mkdirSync(join(dir, 'base/manifest'), { recursive: true })
  writeFileSync(join(dir, 'base/manifest/AndroidManifest.xml'), manifestBytes)
  execFileSync('zip', ['-qr', 'app.aab', 'base'], { cwd: dir })
  return join(dir, 'app.aab')
}

function check(xml: string, aabBytes?: string) {
  return scratch((dir) => {
    writeFileSync(join(dir, 'AndroidManifest.xml'), xml)
    const args = [join(here, 'android-bundle-check.mjs'), join(dir, 'AndroidManifest.xml')]
    if (aabBytes !== undefined) args.push(fakeAab(dir, aabBytes))
    return spawnSync(process.execPath, args, { encoding: 'utf8' })
  })
}

const swap = (from: string | RegExp, to: string) => {
  const changed = merged.replace(from, to)
  assert.notEqual(changed, merged, String(from))
  return changed
}
const permission = (name: string) =>
  swap('<application', `<uses-permission android:name="${name}" />\n<application`)

test('الدمج الحقيقي يمر', () => {
  const result = check(merged, 'com.tawallaha.personal android.permission.DUMP')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /com\.tawallaha\.personal 1\.0\.0 \(1\)/)
})

for (const [name, xml, message] of [
  ['اسم حزمة آخر', swap('package="com.tawallaha.personal"', 'package="com.other.app"'), /package/],
  ['إذن اتصال', permission('android.permission.CALL_PHONE'), /CALL_PHONE/],
  ['إذن ليس من إذون الهاتف أيضًا', permission('android.permission.CAMERA'), /CAMERA/],
  [
    'عتاد هاتف',
    swap('<application', '<uses-feature android:name="android.hardware.telephony" />\n<application'),
    /telephony/,
  ],
  ['فتح روابط tel', swap('<data android:scheme="https" />', '<data android:scheme="tel" />'), /tel/],
  [
    'رابط بدء آخر',
    swap('android:value="https://tawallaha.com/app/"', 'android:value="https://example.com/"'),
    /DEFAULT_URL/,
  ],
  ['دون تحقق من الرابط', swap('android:autoVerify="true"', ''), /autoVerify/],
  ['نطاق تحقق آخر', swap('android:host="tawallaha.com"', 'android:host="example.com"'), /autoVerify/],
  ['مستوى أقل من 36', swap('targetSdkVersion="36"', 'targetSdkVersion="35"'), /targetSdk/],
  ['قابل للتنقيح', swap('android:allowBackup="false"', 'android:debuggable="true"'), /debuggable/],
  [
    'دون asset_statements',
    swap('android:name="asset_statements"', 'android:name="other"'),
    /asset_statements/,
  ],
] as const) {
  test('يُرفض: ' + name, () => {
    const result = check(xml)
    assert.equal(result.status, 1)
    assert.match(result.stderr, message)
  })
}

test('يُرفض: حزمة تحمل إذنًا لا يظهر في ملف الدمج المفحوص', () => {
  const result = check(merged, 'x android.permission.READ_PHONE_STATE y')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /READ_PHONE_STATE/)
})

const SIGN = join(here, 'android-sign.sh')
const KEYS = [
  'ANDROID_UPLOAD_KEYSTORE_B64',
  'ANDROID_UPLOAD_STORE_PASSWORD',
  'ANDROID_UPLOAD_KEY_ALIAS',
  'ANDROID_UPLOAD_KEY_PASSWORD',
]
const sign = (aab: string, temp: string, env: Record<string, string>) =>
  spawnSync('bash', [SIGN, aab], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH!, RUNNER_TEMP: temp, ...env },
  })
const verify = (file: string) => spawnSync('jarsigner', ['-verify', file], { encoding: 'utf8' }).stdout

test('دون أسرار تبقى الحزمة غير موقعة ولا يفشل التشغيل', () => {
  scratch((dir) => {
    const aab = fakeAab(dir, 'x')
    const before = readFileSync(aab)
    // GitHub يمرر السر غير الموجود قيمةً فارغة.
    const result = sign(aab, dir, Object.fromEntries(KEYS.map((key) => [key, ''])))
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /unsigned/)
    assert.deepEqual(readFileSync(aab), before)
  })
})

test('أسرار ناقصة تُوقف التشغيل بأسمائها', () => {
  scratch((dir) => {
    const result = sign(fakeAab(dir, 'x'), dir, { ANDROID_UPLOAD_KEY_ALIAS: 'upload' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /ANDROID_UPLOAD_KEYSTORE_B64/)
    assert.doesNotMatch(result.stderr, /ANDROID_UPLOAD_KEY_ALIAS/)
  })
})

test('بالأسرار الأربعة يوقّع، ولا يطبعها ولا يترك ملف المفتاح', () => {
  scratch((dir) => {
    const secret = 'temp-' + Math.random().toString(36).slice(2)
    const store = join(dir, 'temp.p12')
    execFileSync(
      'keytool',
      [
        '-genkeypair',
        '-keystore',
        store,
        '-storetype',
        'PKCS12',
        '-storepass:env',
        'P',
        '-alias',
        'upload',
        '-keyalg',
        'RSA',
        '-keysize',
        '2048',
        '-validity',
        '2',
        '-dname',
        'CN=test',
      ],
      { env: { PATH: process.env.PATH!, P: secret }, stdio: 'ignore' },
    )
    const encoded = readFileSync(store).toString('base64')
    rmSync(store)
    const temp = join(dir, 'runner')
    mkdirSync(temp)
    const aab = fakeAab(dir, 'x')
    const result = sign(aab, temp, {
      ANDROID_UPLOAD_KEYSTORE_B64: encoded,
      ANDROID_UPLOAD_STORE_PASSWORD: secret,
      ANDROID_UPLOAD_KEY_ALIAS: 'upload',
      ANDROID_UPLOAD_KEY_PASSWORD: secret,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(verify(aab), /jar verified/)
    assert.ok(!(result.stdout + result.stderr).includes(secret))
    assert.deepEqual(readdirSync(temp), [])
  })
})

test('ملف التشغيل: فرع مخصص بالدفع فقط، دون قبول رخص ولا تنزيل SDK', () => {
  const yml = readFileSync(join(root, '.github/workflows/personal-android-bundle.yml'), 'utf8')
  const triggers = /^on:\n([\s\S]*?)^\S/m.exec(yml)![1]
  // لا pull_request: المستودع قد يكون عامًا، ولا تصل الأسرار إلى طلبات الغرباء.
  assert.deepEqual(
    [...triggers.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]),
    ['push'],
  )
  assert.match(triggers, /'android-build\/\*\*'/)
  assert.match(yml, /contents: read/)
  assert.match(yml, /-Pandroid\.builder\.sdkDownload=false/)
  assert.doesNotMatch(yml, /sdkmanager|--licenses|setup-android/)
  for (const key of KEYS) assert.ok(yml.includes(`${key}: \${{ secrets.${key} }}`), key)
  assert.match(yml, /e2e\/personal\/android-bundle-check\.mjs/)
  assert.match(yml, /e2e\/personal\/android-sign\.sh/)
})

/** مصادر التطبيق وخادمه. */
const sources = ['src/portals/personal', 'server/personal', 'shared/contracts/personal'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(tsx?|html|js|webmanifest|xml)$/.test(f) && !/(^|\/)(dist|build)\//.test(f))
    .map((f) => join(dir, f)),
)

test('محادثات فقط: لا روابط اتصال هاتفي ولا سنترال في مصادر التطبيق', () => {
  assert.ok(sources.length > 30)
  assert.deepEqual(
    sources.filter((f) =>
      /\b(tel|sip|callto):(?=[+\d$\/{'"`])|CALL_PHONE|cloud-pbx|\bpbx\b|سنترال/i.test(
        readFileSync(join(root, f), 'utf8'),
      ),
    ),
    [],
  )
})

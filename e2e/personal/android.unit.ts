/**
 * إعدادات مشروع أندرويد (TWA) تطابق STORE.md والتطبيق المنشور المقصود، دون Android SDK.
 * فحص نصوص وملفات فقط: لا يثبت أن المشروع يُبنى ولا أنه يعمل على جهاز.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PACKAGE } from '../../server/personal/static'

const root = fileURLToPath(new URL('../..', import.meta.url))
const android = join(root, 'src/portals/personal/android')
const main = join(android, 'app/src/main')

const read = (path: string) => readFileSync(join(android, path), 'utf8')
const manifest = () => read('app/src/main/AndroidManifest.xml')
const web = () =>
  JSON.parse(readFileSync(join(root, 'src/portals/personal/public/manifest.webmanifest'), 'utf8'))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  )
const value = (kind: 'string' | 'color', name: string) =>
  new RegExp(`<${kind} name="${name}"[^>]*>([\\s\\S]*?)</${kind}>`).exec(
    read(`app/src/main/res/values/${kind}s.xml`),
  )?.[1]
const meta = (name: string) =>
  new RegExp(
    `android:name="android\\.support\\.customtabs\\.trusted\\.${name}"\\s+android:(?:value|resource)="([^"]+)"`,
  ).exec(manifest())?.[1]

test('الحزمة والإصدار كما في STORE.md، واسمها اسم الحزمة التي يعلنها الخادم', () => {
  const gradle = read('app/build.gradle')
  assert.equal(PACKAGE, 'com.tawallaha.personal')
  for (const line of [
    `namespace '${PACKAGE}'`,
    `applicationId '${PACKAGE}'`,
    'compileSdk 36',
    'targetSdk 36',
    'minSdk 26',
    'versionCode 1',
    `versionName '1.0.0'`,
  ])
    assert.ok(gradle.includes(line), line)
})

test('يفتح /app/ على النطاق، ويطلب التحقق من الرابط لما تحته فقط', () => {
  assert.equal(meta('DEFAULT_URL'), 'https://tawallaha.com/app/')
  const link = /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/.exec(
    manifest(),
  )?.[1]
  assert.ok(link)
  assert.match(link, /android:scheme="https"/)
  assert.match(link, /android:host="tawallaha\.com"/)
  assert.match(link, /android:pathPrefix="\/app\/"/)
  const statements = JSON.parse(value('string', 'asset_statements')!.replaceAll('\\"', '"'))
  assert.deepEqual(statements, [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'web', site: 'https://tawallaha.com' },
    },
  ])
})

test('الاسم والألوان كما في manifest التطبيق', () => {
  assert.equal(value('string', 'app_name'), web().name)
  assert.equal(value('color', 'theme'), web().theme_color)
  assert.equal(value('color', 'background'), web().background_color)
})

test('كل مورد مشار إليه موجود', () => {
  const xml = files(main).filter((f) => f.endsWith('.xml'))
  const declared = new Set<string>()
  for (const file of files(join(main, 'res'))) {
    const folder = relative(join(main, 'res'), file).split('/')[0].split('-')[0]
    if (folder === 'values')
      for (const [, kind, name] of readFileSync(file, 'utf8').matchAll(/<(string|color) name="(\w+)"/g))
        declared.add(`${kind}/${name}`)
    else declared.add(`${folder}/${file.split('/').at(-1)!.replace(extname(file), '')}`)
  }
  const used = xml.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/"@(\w+\/\w+)"/g)].map((m) => m[1]),
  )
  assert.ok(used.length > 5)
  assert.deepEqual(
    used.filter((ref) => !declared.has(ref)),
    [],
  )
})

/** أبعاد PNG من ترويسته. */
const size = (path: string) => {
  const png = readFileSync(path)
  return [png.readUInt32BE(16), png.readUInt32BE(20)]
}

test('الأيقونة من الشعار المعتمد: تكيفية بأبعادها، وللمتجر 512', () => {
  const icon = read('app/src/main/res/mipmap-anydpi/ic_launcher.xml')
  assert.match(icon, /<adaptive-icon/)
  assert.match(icon, /@drawable\/ic_launcher_foreground/)
  const drawables = join(main, 'res/drawable-xxxhdpi')
  assert.deepEqual(size(join(drawables, 'ic_launcher_foreground.png')), [432, 432])
  assert.deepEqual(size(join(drawables, 'splash.png')), [768, 768])
  assert.deepEqual(size(join(root, 'docs/portals/personal/store/icon-512.png')), [512, 512])
})

test('لا صلاحيات ولا توقيع ولا أسرار ولا ملفات ثنائية سوى الصور', () => {
  assert.doesNotMatch(manifest(), /uses-permission/)
  assert.ok(existsSync(join(android, '.gitignore')))
  for (const file of files(android)) {
    const path = relative(android, file)
    if (path.startsWith('.gradle/') || path.includes('build/')) continue
    assert.match(path, /\.(gradle|properties|xml|png|md)$|^\.gitignore$/, path)
    if (path.endsWith('.png') || path.endsWith('.md')) continue
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /signingConfig|storePassword|keyPassword|keyAlias/,
      path,
    )
  }
})

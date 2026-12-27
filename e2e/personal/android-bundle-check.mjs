// فحص manifest المدمج (والحزمة إن مُرّرت): node android-bundle-check.mjs <AndroidManifest.xml> [app.aab]
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const PACKAGE = 'com.tawallaha.personal'
const START = 'https://tawallaha.com/app/'
/** الإذن الوحيد المسموح: تضيفه androidx لنفسها بمستوى signature. */
const OWN = PACKAGE + '.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'

const [manifestPath, aab] = process.argv.slice(2)
const xml = readFileSync(manifestPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
const problems = []
const attr = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1]
const all = (pattern) => [...xml.matchAll(pattern)].map((m) => m[1])

if (attr('package') !== PACKAGE) problems.push('package: ' + attr('package'))
for (const name of all(/<uses-permission[\w-]*\s[^>]*?android:name="([^"]*)"/g))
  if (name !== OWN) problems.push('unexpected permission: ' + name)
for (const name of all(/<uses-feature\s[^>]*?android:name="([^"]*)"/g))
  if (name.includes('telephony')) problems.push('telephony feature: ' + name)
for (const scheme of all(/android:scheme="(tel|sip|callto)"/g)) problems.push('phone link: ' + scheme)

const start = /DEFAULT_URL"\s+android:value="([^"]*)"/.exec(xml)?.[1]
if (start !== START) problems.push('DEFAULT_URL: ' + start)
const verified = all(/<intent-filter[^>]*android:autoVerify="true"[^>]*>([\s\S]*?)<\/intent-filter>/g)
const ours = (f) =>
  ['android:scheme="https"', 'android:host="tawallaha.com"', 'android:pathPrefix="/app/"'].every(
    (part) => f.includes(part),
  )
if (!verified.length || !verified.every(ours)) problems.push('autoVerify link is not ' + START)
if (!xml.includes('android:name="asset_statements"')) problems.push('asset_statements is missing')
if (attr('android:targetSdkVersion') !== '36')
  problems.push('targetSdk: ' + attr('android:targetSdkVersion'))
if (attr('android:debuggable') === 'true') problems.push('debuggable build')

if (aab) {
  // manifest داخل الحزمة بصيغة protobuf؛ الأسماء فيه نصوص صريحة.
  const bytes = execFileSync('unzip', ['-p', aab, 'base/manifest/AndroidManifest.xml']).toString(
    'latin1',
  )
  for (const [name] of bytes.matchAll(/android\.permission\.[A-Z_]+/g))
    if (name !== 'android.permission.DUMP') problems.push('permission in bundle: ' + name)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`${PACKAGE} ${attr('android:versionName')} (${attr('android:versionCode')}): ok`)

// The pre-deployment check of source names. It reads the settings files of every fetched branch, and any file given,
// and refuses a Worker that would send to the index with no name or with another Worker's. It changes, deploys and
// sends nothing. Its findings are written for the owner.
//
//   git fetch origin '+refs/heads/*:refs/remotes/origin/*'
//   node src/portals/admin/server/test/source-precheck.mjs [<file | ref:path> …] [--only] [--expect <name>] [--strict]
//
// The name a line must carry is the one its reader declares (`vars.ADMIN_SOURCE_NAME`), or `--expect`; a producer's
// settings never supply it. `--strict`, or a strict reader, refuses when there is none.
//
// Files given are checked with those of the branches, which is how a change is checked before it is committed;
// `--only` leaves the branches out.
// Exit 0: every sending Worker has its own name, and the expected one where there is one. 1: refused. 2: no file declares the events door, so nothing was
// checked.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { explain, precheck } from './source-rules.mjs'
import { parseJsonc } from './staging-rules.mjs'

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { only: { type: 'boolean' }, strict: { type: 'boolean' }, expect: { type: 'string' } },
})
if (options.expect !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(options.expect))
  throw new Error('--expect is not a short name in small letters, digits and hyphens')
const root = resolve(new URL('../../../../..', import.meta.url).pathname)
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
const SETTINGS = /(^|\/)wrangler[^/]*\.(jsonc|json|toml)$/

/** A file that cannot be parsed is reported, never skipped. */
const file = (where, path, text) => {
  try {
    return path.endsWith('.toml') ? { where } : { where, config: parseJsonc(text) }
  } catch {
    return { where }
  }
}

const files = []
if (!options.only) {
  /** The same file on several branches is read once. */
  const seen = new Map()
  for (const ref of git('for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin').split('\n')) {
    if (!ref.startsWith('origin/') || ref === 'origin/HEAD') continue
    for (const entry of git('ls-tree', '-r', ref).split('\n')) {
      const [meta, path] = entry.split('\t')
      // The tests' own settings are not deployed.
      if (!path || !SETTINGS.test(path) || path.includes('/test/')) continue
      const key = `${path} ${meta.split(' ')[2]}`
      if (seen.has(key)) continue
      seen.set(key, true)
      files.push(file(`${ref}:${path}`, path, git('show', `${ref}:${path}`)))
    }
  }
}
for (const spec of positionals) {
  if (existsSync(spec)) files.push(file(resolve(spec), spec, await readFile(spec, 'utf8')))
  else if (spec.includes(':')) files.push(file(spec, spec, git('show', spec)))
  else throw new Error('no such file: ' + spec)
}

const { checked, findings, uncompared } = precheck(files, { expect: options.expect, strict: options.strict })
console.log(`${files.length} settings files read, ${checked} Workers bound to the events door`)
for (const finding of findings) console.log(`${finding.level.toUpperCase()} ${explain(finding)}`)
const refused = findings.some((f) => f.level === 'reject')
if (refused) console.log('مرفوض: لا تنشر قبل التصحيح.')
else if (!checked) console.log('لم يُفحص شيء: لا ملف يربط ADMIN_EVENTS بعد. أعد الفحص بعد إضافة السطر وقبل النشر.')
else console.log('لكل عامل مرسل اسم خاص به.')
if (uncompared && !refused)
  console.log(`تنبيه: ${uncompared} من الأسماء لم يُقارن باسم متوقع (لا ADMIN_SOURCE_NAME في القارئ ولا --expect)، فالخطأ المطبعي لا يُكشف.`)
process.exitCode = refused ? 1 : checked ? 0 : 2

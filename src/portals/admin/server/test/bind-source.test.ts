import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SERVED } from '../binding.js'

const script = fileURLToPath(new URL('../bind-source.mjs', import.meta.url))
const folder = mkdtempSync(join(tmpdir(), 'bind-source-'))
after(() => rmSync(folder, { recursive: true, force: true }))

const BASE = `// a comment
{ "name": "the-console", "main": "src/host.ts", "assets": { "directory": "./dist/site", "binding": "ASSETS" },
  "routes": [{ "pattern": "example.test/admin/*" }], "account_id": "a".repeat }`.replace('"a".repeat', '"acct"')
const base = join(folder, 'console.jsonc')
writeFileSync(base, BASE)

let n = 0
function run(args: Record<string, string | undefined>) {
  const out = join(folder, `bound-${++n}.jsonc`)
  const all = { base, service: 'some-reader', serves: 'requests,users', out, ...args }
  const done = spawnSync(process.execPath, [script, ...Object.entries(all).flatMap(([k, v]) => (v === undefined ? [] : ['--' + k, v]))], { encoding: 'utf8' })
  return { status: done.status, said: done.stdout + done.stderr, file: () => JSON.parse(readFileSync(all.out!, 'utf8')), out: all.out! }
}

test('the generated file is the base with the two settings, and nothing else changed', () => {
  const done = run({})
  assert.equal(done.status, 0, done.said)
  const { services, vars, ...rest } = done.file()
  assert.deepEqual(services, [{ binding: 'ADMIN_SOURCE', service: 'some-reader', entrypoint: 'AdminRead' }])
  assert.deepEqual(vars, { ADMIN_SOURCE_SERVES: 'requests,users' })
  assert.deepEqual(rest, JSON.parse(BASE.replace('// a comment\n', '')))
  assert.equal(readFileSync(base, 'utf8'), BASE, 'the base was changed')
  assert.match(done.said, /لم يُنشر/)
})

test('a file written elsewhere still points at the same code and pages', () => {
  const out = join(mkdtempSync(join(folder, 'deeper-')), 'bound.jsonc')
  const done = run({ out })
  assert.equal(done.status, 0, done.said)
  assert.deepEqual([done.file().main, done.file().assets.directory], ['../src/host.ts', '../dist/site'])
})

test('nothing is assumed: no service name, no list and no file to write mean no file', () => {
  for (const missing of ['service', 'serves', 'out']) {
    const done = run({ [missing]: undefined })
    assert.equal(done.status, 1, missing + ': ' + done.said)
  }
  for (const [name, value] of [['service', ''], ['service', 'Not A Name'], ['service', 'the-console'], ['serves', ''], ['serves', 'chats'], ['serves', 'requests,messages'], ['serves', 'requestDetail']] as const) {
    const done = run({ [name]: value })
    assert.equal(done.status, 1, `${name}=${value}: ${done.said}`)
    assert.throws(() => done.file(), /ENOENT/)
  }
})

test('an existing file is never written over, the base least of all', () => {
  for (const out of [base, run({}).out]) {
    const before = readFileSync(out, 'utf8')
    assert.equal(run({ out }).status, 1)
    assert.equal(readFileSync(out, 'utf8'), before)
  }
})

test('a base that already connects a source is refused rather than replaced', () => {
  const bound = run({}).out
  const done = run({ base: bound })
  assert.equal(done.status, 1, done.said)
})

test('every source the server knows can be named, and no other', () => {
  const done = run({ serves: SERVED.join(',') })
  assert.equal(done.status, 0, done.said)
  assert.equal(done.file().vars.ADMIN_SOURCE_SERVES, SERVED.join(','))
})

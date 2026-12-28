/** The rules the staging check holds the three Workers' settings to: docs/portals/admin/SOURCE_BINDING.md. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { judge, parseJsonc, STAGING_ACCOUNT } from './staging-rules.mjs'

const account_id = STAGING_ACCOUNT
const quiet = { workers_dev: false, preview_urls: false, observability: { enabled: false } }
/** The three files as the contract asks for them. */
const agreed = () => structuredClone({
  console: {
    name: 'tawallaha-admin', account_id, main: 'src/portals/admin/server/host.ts', compatibility_date: '2025-12-01',
    compatibility_flags: ['nodejs_compat'], ...quiet,
    assets: { directory: './dist/admin-site', binding: 'ASSETS', run_worker_first: true },
    durable_objects: { bindings: [{ name: 'ADMIN_IDENTITY', class_name: 'AdminIdentity' }] },
    migrations: [{ tag: 'admin-v1', new_sqlite_classes: ['AdminIdentity'] }],
    routes: [{ pattern: 'tawallaha.com/admin/*', zone_name: 'tawallaha.com' }],
    services: [{ binding: 'ADMIN_SOURCE', service: 'tawallaha-admin-read', entrypoint: 'AdminRead' }],
    vars: { ADMIN_SOURCE_SERVES: 'requests,users' },
  },
  reader: {
    name: 'tawallaha-admin-read', account_id, main: 'server/directory-worker.ts', compatibility_date: '2025-12-01',
    compatibility_flags: ['nodejs_compat'], ...quiet,
    durable_objects: { bindings: [{ name: 'ADMIN_INDEX', class_name: 'AdminIndex' }] },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['AdminIndex'] }],
  },
  source: {
    name: 'tawallaha-wa-stage', account_id, main: 'server/wa/stage.ts', compatibility_date: '2025-12-01', ...quiet,
    durable_objects: { bindings: [{ name: 'CHATS', class_name: 'PilotChat' }] },
    services: [{ binding: 'ADMIN_EVENTS', service: 'tawallaha-admin-read', entrypoint: 'AdminEvents', props: { source: 'wa-staging' } }],
    vars: { PILOT: 'on' },
  },
})

/** What is found after `change`, as `level where: what` lines. */
const after = (change = () => {}) => {
  const files = agreed()
  change(files)
  return judge(files).map((f) => `${f.level} ${f.where}: ${f.what}`)
}
const only = (lines, level, where, word) => {
  assert.equal(lines.length, 1, lines.join(' | ') || 'nothing was found')
  assert.match(lines[0], new RegExp(`^${level} ${where}: .*${word}`))
}

test('the files as the contract asks for them raise nothing', () => assert.deepEqual(after(), []))

test('each of the three must deploy to the staging account', () => {
  for (const where of ['console', 'reader', 'source'])
    only(after((f) => (f[where].account_id = '66e01b0ec76d40bce69c033f00ef0f73')), 'reject', where, 'account')
})

test('a file that names no account cannot be checked, so it is incomplete', () => {
  for (const where of ['console', 'reader', 'source']) only(after((f) => delete f[where].account_id), 'missing', where, 'account_id')
})

test('neither admin Worker may reach the storage or the code of another', () => {
  const chats = { name: 'CHATS', class_name: 'PilotChat', script_name: 'tawallaha-wa-stage' }
  for (const where of ['console', 'reader']) {
    only(after((f) => f[where].durable_objects.bindings.push(chats)), 'reject', where, 'CHATS')
    only(after((f) => (f[where].services = [...(f[where].services ?? []), { binding: 'WA', service: 'tawallaha-wa-stage', entrypoint: 'partnerRequests' }])), 'reject', where, 'WA')
    for (const key of ['kv_namespaces', 'r2_buckets', 'd1_databases', 'queues', 'tail_consumers', 'env', 'logpush'])
      only(after((f) => (f[where][key] = [{}])), 'reject', where, key)
  }
  // The index's own binding, pointed at another script, is that script's storage.
  only(after((f) => (f.reader.durable_objects.bindings[0].script_name = 'tawallaha-wa-stage')), 'reject', 'reader', 'ADMIN_INDEX')
})

test('the reader and the console keep to the addresses and silence the contract gives them', () => {
  for (const key of ['workers_dev', 'preview_urls'])
    for (const where of ['console', 'reader']) {
      only(after((f) => (f[where][key] = true)), 'reject', where, key)
      // Left out, wrangler may give the Worker a public address.
      only(after((f) => delete f[where][key]), 'reject', where, key)
    }
  only(after((f) => (f.reader.routes = [{ pattern: 'tawallaha.com/x' }])), 'reject', 'reader', 'routes')
  only(after((f) => (f.reader.observability = { enabled: true })), 'reject', 'reader', 'observability')
  only(after((f) => (f.reader.vars = { WABA_ID: '1' })), 'reject', 'reader', 'vars')
})

test('a secret written in a file is refused, and its value is not repeated', () => {
  const lines = after((f) => (f.console.vars.ADMIN_SEAL_KEY = 'a'.repeat(64)))
  only(lines, 'reject', 'console', 'ADMIN_SEAL_KEY')
  assert.ok(!lines[0].includes('aaaa'))
})

test("the key their producer derives ids with is a secret, and never a line of a file", () => {
  const lines = after((f) => (f.source.vars.ADMIN_ID_KEY = 'k'.repeat(40)))
  only(lines, 'reject', 'source', 'ADMIN_ID_KEY')
  assert.ok(!lines[0].includes('kkkk'))
})

test('each missing piece of the link is named', () => {
  only(after((f) => delete f.console.services), 'missing', 'console', 'ADMIN_SOURCE')
  only(after((f) => delete f.console.vars), 'missing', 'console', 'ADMIN_SOURCE_SERVES')
  only(after((f) => (f.console.vars.ADMIN_SOURCE_SERVES = '')), 'missing', 'console', 'ADMIN_SOURCE_SERVES')
  only(after((f) => (f.console.vars.ADMIN_SOURCE_SERVES = 'requests')), 'missing', 'console', 'users')
  only(after((f) => delete f.source.services), 'missing', 'source', 'ADMIN_EVENTS')
  only(after((f) => (f.reader.durable_objects.bindings = [])), 'missing', 'reader', 'ADMIN_INDEX')
  only(after((f) => delete f.reader.migrations), 'missing', 'reader', 'migration')
  for (const where of ['console', 'reader']) only(after((f) => delete f[where].compatibility_flags), 'missing', where, 'nodejs_compat')
})

test('a link to the wrong door is refused', () => {
  for (const wrong of [{ entrypoint: 'AdminEvents' }, { entrypoint: undefined }, { service: 'tawallaha-admin' }])
    only(after((f) => Object.assign(f.console.services[0], wrong)), 'reject', 'console', 'ADMIN_SOURCE')
  for (const wrong of [{ entrypoint: 'AdminRead' }, { entrypoint: undefined }, { service: 'somewhere' }])
    only(after((f) => Object.assign(f.source.services[0], wrong)), 'reject', 'source', 'ADMIN_EVENTS')
  // Another name for a door into the reader is the same door.
  only(after((f) => f.source.services.push({ binding: 'PEEK', service: 'tawallaha-admin-read', entrypoint: 'AdminRead' })), 'reject', 'source', 'PEEK')
  only(after((f) => (f.reader.name = 'tawallaha-reader')), 'reject', 'reader', 'name')
  only(after((f) => (f.reader.main = 'server/other.ts')), 'reject', 'reader', 'main')
  only(after((f) => (f.console.main = 'src/other.ts')), 'reject', 'console', 'main')
})

test('the source declares who it is on its binding, or the index takes nothing from it', () => {
  for (const props of [undefined, {}])
    only(after((f) => (f.source.services[0].props = props)), 'missing', 'source', 'props.source')
  for (const source of ['Has Spaces', 966500000000, '-x', 'a'.repeat(65)])
    only(after((f) => (f.source.services[0].props = { source })), 'reject', 'source', 'props.source')
})

test('the console asks only for what the event source feeds', () => {
  for (const extra of ['partners', 'requestDetail', 'everything'])
    only(after((f) => (f.console.vars.ADMIN_SOURCE_SERVES = `requests,users,${extra}`)), 'reject', 'console', extra)
})

test('a settings file is read as wrangler reads it: comments and trailing commas, and none of it inside text', () => {
  const file = `// head
  {
    "name": "a//b", /* a block
    over lines */ "url": "https://x.example/*not*/", // tail
    "quote": "say \\"//\\" twice",
    "list": [1, 2,],
    "text": "a, ]",
  }`
  assert.deepEqual(parseJsonc(file), { name: 'a//b', url: 'https://x.example/*not*/', quote: 'say "//" twice', list: [1, 2], text: 'a, ]' })
  assert.throws(() => parseJsonc('{"a": }'))
})

test('the isolated test settings are the deployed ones under other names, with no account and no public door', async () => {
  const read = async (path) => parseJsonc(await readFile(new URL(path, import.meta.url), 'utf8'))
  const [reader, events, site] = await Promise.all(
    ['isolated/reader.jsonc', '../../wrangler.admin-read.events.jsonc', 'isolated/console.jsonc'].map(read))
  const common = ['compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls', 'observability', 'durable_objects', 'migrations']
  for (const key of common) assert.deepEqual(reader[key], events[key], key)
  assert.deepEqual(Object.keys(reader).sort(), [...common, 'name', 'main'].sort(), 'the reader holds nothing else: no CHATS, no vars')
  assert.deepEqual(reader.durable_objects.bindings, [{ name: 'ADMIN_INDEX', class_name: 'AdminIndex' }])
  assert.deepEqual(site.services, [{ binding: 'ADMIN_SOURCE', service: reader.name, entrypoint: 'AdminRead' }])
  assert.deepEqual(site.vars, { ADMIN_SOURCE_SERVES: 'requests,users' })
  for (const file of [reader, site]) {
    assert.match(file.name, /-isolated$/)
    for (const key of ['account_id', 'routes', 'route', 'env']) assert.equal(file[key], undefined, `${file.name}: ${key}`)
    assert.deepEqual([file.workers_dev, file.preview_urls], [false, false])
  }
})

const PRODUCER = `sr_${'c'.repeat(24)}`
const declare = (f, producer = PRODUCER) => (f.source.services[0].props.producer = producer)

test('the reader may be told how strict to be about the producer identity, and nothing else', () => {
  assert.deepEqual(after((f) => (f.reader.vars = { ADMIN_SOURCE_CHECK: 'optional' })), [])
  assert.deepEqual(after((f) => { f.reader.vars = { ADMIN_SOURCE_CHECK: 'strict', ADMIN_SOURCE_NAME: 'wa-staging' }; declare(f) }), [])
  only(after((f) => (f.reader.vars = { ADMIN_SOURCE_CHECK: 'Strict' })), 'reject', 'reader', 'ADMIN_SOURCE_CHECK')
  only(after((f) => (f.reader.vars = { ADMIN_ID_KEY: 'x' })), 'reject', 'reader', 'ADMIN_ID_KEY')
})

test('a declared producer identity must be in its form, and a strict reader needs one', () => {
  assert.deepEqual(after((f) => declare(f)), [])
  only(after((f) => declare(f, 'sr_short')), 'reject', 'source', 'props.producer')
  only(after((f) => (f.reader.vars = { ADMIN_SOURCE_CHECK: 'strict', ADMIN_SOURCE_NAME: 'wa-staging' })), 'missing', 'source', 'props.producer')
})

test("the reader may name who feeds it, and the source's line is held to that name", () => {
  assert.deepEqual(after((f) => (f.reader.vars = { ADMIN_SOURCE_NAME: 'wa-staging' })), [])
  only(after((f) => (f.reader.vars = { ADMIN_SOURCE_NAME: 'wa-stagin' })), 'reject', 'source', 'ADMIN_SOURCE_NAME')
  only(after((f) => (f.reader.vars = { ADMIN_SOURCE_NAME: 'Has Space' })), 'reject', 'reader', 'ADMIN_SOURCE_NAME')
  only(after((f) => { f.reader.vars = { ADMIN_SOURCE_CHECK: 'strict' }; declare(f) }), 'missing', 'reader', 'ADMIN_SOURCE_NAME')
})

test('the reader may be told to use a separate index, only with the name of who is to feed it', () => {
  assert.deepEqual(after((f) => (f.reader.vars = { ADMIN_INDEX_NAME: 'after-typo', ADMIN_SOURCE_NAME: 'wa-staging' })), [])
  only(after((f) => (f.reader.vars = { ADMIN_INDEX_NAME: 'Has Space', ADMIN_SOURCE_NAME: 'wa-staging' })), 'reject', 'reader', 'ADMIN_INDEX_NAME')
  only(after((f) => (f.reader.vars = { ADMIN_INDEX_NAME: 'after-typo' })), 'missing', 'reader', 'ADMIN_SOURCE_NAME')
})

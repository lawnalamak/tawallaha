// No invented number when the binding is down, inside workerd on this machine: the real console → a switch on its
// private binding → the real reader and index, filled by an invented producer. Numbers are shown first, so that the
// check can tell them from their absence; then the binding is broken one way at a time.
//   node src/portals/admin/server/test/outage.workerd.mjs [tools folder]
import assert from 'node:assert/strict'
import { assertNothingShown, consoleWorkers, jsonc, noNetwork, numbers, QUEUE, server, signedIn, toolsIn } from './workerd-kit.mjs'

const tools = toolsIn(process.argv[2])
const config = await jsonc(server + '../wrangler.admin-read.jsonc')
const chats = config.durable_objects.bindings.find((b) => b.name === 'CHATS')
const readerScript = await tools.bundle({ entryPoints: [server + 'directory-worker.ts'] })

const letters = (n) => String.fromCharCode(97 + (n % 16)).padStart(24, 'a')
const RQ = 'rq_' + letters(1)

/** One stuck request and one person, promised complete as of `promised`. */
function events(promised) {
  const version = Date.now() - 2000
  return [
    { type: 'upsert', resource: 'users', version, record: { id: 'us_' + letters(1), createdAt: version } },
    { type: 'upsert', resource: 'requests', version, record: { id: RQ, userId: 'us_' + letters(1), status: 'stuck', createdAt: version, attentionSince: version } },
    ...['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version: promised, complete: true, since: 0 })),
  ]
}

async function scenario(name, { bound, serves, fed = true, promised = Date.now() - 1000 } = {}, run) {
  const { workers, owner } = await consoleWorkers(tools, { reader: config.name, bound, serves })
  const mf = new tools.Miniflare({
    workers: [
      ...workers,
      {
        name: config.name, modules: true, script: readerScript, compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags, outboundService: noNetwork,
        durableObjects: {
          [chats.name]: { className: chats.class_name, scriptName: chats.script_name, useSQLite: true },
          ADMIN_INDEX: { className: 'AdminIndex', useSQLite: true },
        },
        bindings: config.vars,
      },
      {
        name: 'producer', modules: true, compatibilityDate: '2025-12-01', outboundService: noNetwork,
        serviceBindings: { ADMIN_EVENTS: { name: config.name, entrypoint: 'AdminEvents', props: { source: 'invented-producer' } } },
        script: `export default {fetch: (request, env) => env.ADMIN_EVENTS.fetch(request)}`,
      },
      {
        name: chats.script_name, modules: true, compatibilityDate: '2025-12-01', outboundService: noNetwork,
        durableObjects: { [chats.name]: { className: chats.class_name, useSQLite: true } },
        script: `export class ${chats.class_name} { fetch() { return Response.json([]) } }
          export default {fetch: () => new Response(null, {status: 404})}`,
      },
    ],
  })
  try {
    const console_ = await signedIn(mf, owner)
    if (fed) {
      const reply = await (await mf.getWorker('producer')).fetch('https://events/v1/events', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: events(promised) }),
      })
      assert.equal(reply.status, 200)
      assert.ok((await reply.json()).results.every((r) => r === 'applied'))
    }
    await run(console_)
    console.log('PASS', name)
  } finally {
    await mf.dispose()
  }
}

/** The check can see a number: the home page and the lists give them while the binding is up. */
async function shows({ api }) {
  const shown = numbers((await api('snapshot')).body)
  for (const key of ['requests', 'open', 'stuck', 'newUsers', 'daily', 'statusMix']) assert.ok(shown.includes(key), key)
  const list = (await api('list/requests', {})).body
  assert.deepEqual([list.total, list.counts, list.rows.length], [1, { stuck: 1 }, 1])
  assert.equal((await api('list/requests', QUEUE)).body.total, 1)
}

for (const [mode, how] of [
  ['throws', 'the reader is gone'],
  ['404', 'an older reader that does not know the question'],
  ['500', 'the reader fails'],
  ['503', 'the index fails'],
  ['hangs', 'the reader never answers'],
  ['page', 'another Worker answers with a page'],
  ['empty', 'the answer has nothing in it'],
  ['redirect', 'the answer points elsewhere'],
])
  await scenario(`no number while ${how}, and numbers again once it is back`, {}, async (console_) => {
    await shows(console_)
    await console_.cut(mode)
    await assertNothingShown(console_.api, 'unavailable', RQ)
    await console_.cut('up')
    await shows(console_)
  })

for (const [how, options] of [
  ['the console has no binding', { bound: false }],
  ['the binding serves nothing', { serves: '' }],
  ['no producer has ever spoken', { fed: false, serves: 'requests,users,requestDetail' }],
])
  await scenario(`not connected, with no number: ${how}`, options, async ({ api }) => {
    const overview = (await api('snapshot')).body
    assert.deepEqual(numbers(overview), [])
    assert.equal(overview.asOf, null)
    for (const list of ['requests', 'users'])
      assert.deepEqual(await api('list/' + list, {}), { status: 503, body: { error: 'not_connected' } }, list)
  })

await scenario('a producer gone silent: the records are listed as a part, and nothing is counted', { promised: Date.now() - 2 * 3600000 }, async ({ api }) => {
  const overview = (await api('snapshot')).body
  assert.deepEqual(numbers(overview), [])
  assert.equal(overview.figures.requests.state, 'partial')
  for (const query of [{}, QUEUE]) {
    const list = (await api('list/requests', query)).body
    assert.deepEqual([list.partial, list.total, list.counts, list.rows.length], [true, undefined, undefined, 1])
  }
})

// The settings for the event source alone (docs/portals/admin/SOURCE_BINDING.md): a reader that can reach nothing
// of the WhatsApp Worker. No Worker of its name exists here, so a binding left to it would not start.
{
  const events_ = await jsonc(server + '../wrangler.admin-read.events.jsonc')
  assert.deepEqual(events_.durable_objects.bindings, [{ name: 'ADMIN_INDEX', class_name: 'AdminIndex' }])
  assert.deepEqual(
    ['name', 'main', 'compatibility_date', 'compatibility_flags', 'migrations'].map((key) => events_[key]),
    ['name', 'main', 'compatibility_date', 'compatibility_flags', 'migrations'].map((key) => config[key]),
    'it must be the same Worker with the same index storage',
  )
  assert.deepEqual([events_.workers_dev, events_.preview_urls, events_.observability], [false, false, { enabled: false }])
  for (const key of ['vars', 'services', 'routes', 'route', 'kv_namespaces', 'r2_buckets', 'd1_databases', 'queues'])
    assert.equal(events_[key], undefined, key)

  const { workers, owner } = await consoleWorkers(tools, { reader: events_.name, serves: 'requests,users' })
  const mf = new tools.Miniflare({
    workers: [
      ...workers,
      {
        name: events_.name, modules: true, script: readerScript, compatibilityDate: events_.compatibility_date,
        compatibilityFlags: events_.compatibility_flags, outboundService: noNetwork,
        durableObjects: { ADMIN_INDEX: { className: 'AdminIndex', useSQLite: true } },
      },
      {
        name: 'producer', modules: true, compatibilityDate: '2025-12-01', outboundService: noNetwork,
        serviceBindings: { ADMIN_EVENTS: { name: events_.name, entrypoint: 'AdminEvents', props: { source: 'invented-producer' } } },
        script: `export default {fetch: (request, env) => env.ADMIN_EVENTS.fetch(request)}`,
      },
    ],
  })
  try {
    const console_ = await signedIn(mf, owner)
    await (await mf.getWorker('producer')).fetch('https://events/v1/events', {
      method: 'POST', body: JSON.stringify({ events: events(Date.now() - 1000) }),
    })
    await shows(console_)
    assert.deepEqual(await console_.api('list/partners', {}), { status: 503, body: { error: 'not_connected' } })
    assert.equal((await console_.api('requests/' + RQ)).body.detail, 'not_connected')
    await console_.cut('throws')
    await assertNothingShown(console_.api, 'unavailable', RQ, ['requests', 'users'])
    console.log('PASS the event source alone needs no access to WhatsApp: requests and people only, and no number when cut')
  } finally {
    await mf.dispose()
  }
}

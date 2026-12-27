// The private binding end to end with the event source from intelligence-engine, inside workerd on this machine:
// a customer's signed WhatsApp messages → the real WhatsApp Worker and `PilotChat` of the checkout given → its
// ADMIN_EVENTS binding → `AdminEvents` → the index → `AdminRead` → the console's `host.ts`. Only the model's answer
// and Meta are faked; the customer, the partner and the messages are invented and nothing leaves.
//
//   node src/portals/admin/server/test/source.workerd.mjs <intelligence-engine checkout>
//        [--tools <folder>] [--reader <the reader's wrangler file>] [--stand-in]
//
// The settings the three Workers are deployed with are judged apart, by staging-check.mjs, which also runs this.
//
// Exit 0: the checkout's own producer reached the console. 2: it cannot yet (the reason is printed). 1: a fault.
// `--stand-in` puts a producer of this file's around the real `PilotChat`, to run the rest before theirs exists; it
// is no substitute for theirs, and the run says so.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  assertNothingShown, consoleWorkers, jsonc, noNetwork, numbers, QUEUE, server, signedIn, toolsIn,
} from './workerd-kit.mjs'
import { NEED, PARTNER, until, uses, whatsapp, whatsappScript } from './whatsapp-kit.mjs'

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { tools: { type: 'string' }, reader: { type: 'string' }, 'stand-in': { type: 'boolean' } },
})
assert.ok(positionals[0], 'usage: source.workerd.mjs <intelligence-engine checkout> [--tools …] [--reader …] [--stand-in]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')
const mine = await jsonc(options.reader ? resolve(options.reader) : server + '../wrangler.admin-read.events.jsonc')
const chats = mine.durable_objects.bindings.find((b) => b.name === 'CHATS')
const blocked = []

// A reader of the partner directory must name the same Worker and number; the event source's own reader names neither.
if (chats) {
  assert.equal(chats.script_name, theirs.name, 'the reader binds another Worker')
  assert.deepEqual(mine.vars, { WABA_ID: theirs.vars.WABA_ID, PHONE_ID: theirs.vars.PHONE_ID })
}

const built = await uses(checkout + '/server')
const staging = existsSync(checkout + '/wrangler.tawallaha-stage.jsonc') ? await jsonc(checkout + '/wrangler.tawallaha-stage.jsonc') : {}
const declared = [theirs, staging].flatMap((file) => file.services ?? []).filter((s) => s.binding === 'ADMIN_EVENTS')
for (const { service, entrypoint } of declared)
  assert.deepEqual([service, entrypoint], [mine.name, 'AdminEvents'], 'ADMIN_EVENTS leads elsewhere')
if (!built) blocked.push('NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
else if (!declared.length) blocked.push('no wrangler file of theirs declares ADMIN_EVENTS: the binding in this run is the test\'s')
const standIn = options['stand-in']
if (standIn) assert.ok(!built, 'the checkout has its own producer: run without --stand-in')

const whatsappBundle = await whatsappScript(tools, checkout, { standIn })
const readerScript = await tools.bundle({ entryPoints: [server + 'directory-worker.ts'] })

const CUSTOMER = '966511111111'

/** The partner directory has its own check (ops/admin); here only what the event source feeds. */
const SERVED = ['requests', 'users']
const source = whatsapp({ theirs, script: whatsappBundle, events: built || standIn ? mine.name : undefined, customers: [CUSTOMER] })

const { workers, owner } = await consoleWorkers(tools, { reader: mine.name, serves: SERVED.join() })
const mf = new tools.Miniflare({
  workers: [
    ...workers,
    {
      name: mine.name, modules: true, script: readerScript, compatibilityDate: mine.compatibility_date,
      compatibilityFlags: mine.compatibility_flags, outboundService: noNetwork,
      durableObjects: {
        ...(chats && { [chats.name]: { className: chats.class_name, scriptName: chats.script_name, useSQLite: true } }),
        ADMIN_INDEX: { className: 'AdminIndex', useSQLite: true },
      },
      bindings: mine.vars ?? {},
    },
    source.definition,
  ],
})

try {
  const secrets = [CUSTOMER, PARTNER.number, NEED, 'ميزانيتي', PARTNER.name, 'fixture-', ...(source.idKey ? [source.idKey] : [])]
  const { api, cut } = await signedIn(mf, owner, secrets)
  const chat = source.talk(mf)
  const thread = () => chat.thread(CUSTOMER)
  const say = (text) => chat.say(CUSTOMER, text)

  await assertNothingShown(api, 'not_connected', 'rq_' + 'a'.repeat(24), SERVED)
  await chat.join()
  await say(NEED)
  assert.ok((await thread()).thread.proposal, 'their code holds no request to approve after the need')
  await say('أرسل لهم')
  const stored = await thread()
  assert.ok(stored.thread.collection?.invites?.length, 'their code holds no request after the approval')
  console.log('PASS a customer asked and approved through the signed webhook: WhatsApp now holds a real request')
  secrets.push(stored.id, stored.thread.collection.token, ...stored.thread.collection.invites.flatMap((i) => [i.id, i.key, i.provider]))

  if (!built && !standIn) {
    await assertNothingShown(api, 'not_connected', 'rq_' + 'a'.repeat(24), SERVED)
    console.log('PASS with that request there and no producer, the console says not connected and shows no number')
  } else {
    const listed = await until(async () => {
      const list = await api('list/requests', {})
      return list.status === 200 && list.body.rows.length ? list.body : undefined
    }, 'the request in the console')
    const [row] = listed.rows
    assert.match(row.id, /^rq_[a-p]{24}$/)
    assert.equal((await api('requests/' + row.id)).status, 200)
    const people = (await api('list/users', {})).body
    assert.match(people.rows[0]?.id ?? '', /^us_[a-p]{24}$/)
    console.log('PASS the request and its person reached the console under derived ids, with no number, name or message')

    for (const mode of ['throws', 'hangs']) {
      await cut(mode)
      await assertNothingShown(api, 'unavailable', row.id, SERVED)
      await cut('up')
      assert.equal((await api('list/requests', {})).body.rows[0].id, row.id)
    }
    console.log('PASS cut the binding over those records: no number, row or zero, and they are back with it')

    await say('امسح المحادثة')
    await until(async () => {
      const rows = (await api('list/requests', {})).body.rows ?? []
      return !rows.some((r) => r.id === row.id && !['cancelled', 'completed'].includes(r.status))
    }, 'the cleared request leaving the open ones')
    assert.equal((await api('list/requests', QUEUE)).body.rows.length, 0)
    console.log('PASS the customer cleared the conversation and the request is no longer open in the console')
    const overview = (await api('snapshot')).body
    console.log('     home page figures:', numbers(overview).join(', ') || 'none (the producer has not promised coverage)')
  }
} finally {
  await mf.dispose()
}

if (standIn) console.log('STAND-IN: the producer above is this file\'s, not intelligence-engine\'s')
for (const reason of blocked) console.log('BLOCKED', reason)
// One line for staging-check.mjs: a stand-in's success is never recorded as the producer's.
console.log(`RESULT producer=${built ? 'passed' : 'not_built'} stand-in=${standIn ? 'passed' : 'not_run'}`)
process.exitCode = blocked.length ? 2 : 0

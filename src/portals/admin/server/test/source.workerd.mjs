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
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  assertNothingShown, consoleWorkers, jsonc, noNetwork, numbers, QUEUE, server, signedIn, toolsIn,
} from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { tools: { type: 'string' }, reader: { type: 'string' }, 'stand-in': { type: 'boolean' } },
})
assert.ok(positionals[0], 'usage: source.workerd.mjs <intelligence-engine checkout> [--tools …] [--reader …] [--stand-in]')
const whatsapp = resolve(positionals[0])
const tools = toolsIn(options.tools)
const theirs = await jsonc(whatsapp + '/wrangler.tawallaha.jsonc')
const mine = await jsonc(options.reader ? resolve(options.reader) : server + '../wrangler.admin-read.events.jsonc')
const chats = mine.durable_objects.bindings.find((b) => b.name === 'CHATS')
const blocked = []

// A reader of the partner directory must name the same Worker and number; the event source's own reader names neither.
if (chats) {
  assert.equal(chats.script_name, theirs.name, 'the reader binds another Worker')
  assert.deepEqual(mine.vars, { WABA_ID: theirs.vars.WABA_ID, PHONE_ID: theirs.vars.PHONE_ID })
}

/** A producer is code that uses the binding, not a mention of it in a comment or a test. */
async function uses(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory() ? await uses(path)
      : /(?<!\.test)\.[cm]?[jt]s$/.test(entry.name) &&
        /\bADMIN_EVENTS\b/.test((await readFile(path, 'utf8')).replace(/\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*$/gm, '')))
      return true
  }
  return false
}
const built = await uses(whatsapp + '/server')
const staging = existsSync(whatsapp + '/wrangler.tawallaha-stage.jsonc') ? await jsonc(whatsapp + '/wrangler.tawallaha-stage.jsonc') : {}
const declared = [theirs, staging].flatMap((file) => file.services ?? []).filter((s) => s.binding === 'ADMIN_EVENTS')
for (const { service, entrypoint } of declared)
  assert.deepEqual([service, entrypoint], [mine.name, 'AdminEvents'], 'ADMIN_EVENTS leads elsewhere')
if (!built) blocked.push('NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
else if (!declared.length) blocked.push('no wrangler file of theirs declares ADMIN_EVENTS: the binding in this run is the test\'s')
const standIn = options['stand-in']
if (standIn) assert.ok(!built, 'the checkout has its own producer: run without --stand-in')

/**
 * The stand-in. It reads what the real object stored and says it in the contract's words: one person per
 * conversation, and one request while there is a proposal or a collection.
 */
const STAND_IN = `
const letters = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 12),
  (b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('')
export class PilotChat extends Real {
  constructor(state, env) { super(state, env); this.kept = state.storage; this.me = state.id.toString(); this.events = env.ADMIN_EVENTS }
  async fetch(request) { const reply = await super.fetch(request); await this.tell(); return reply }
  async alarm(...args) { await super.alarm(...args); await this.tell() }
  async tell() {
    const thread = await this.kept.get('thread')
    const state = (await this.kept.get('stand-in')) ?? {version: 0, seq: 0}
    // A partner's own conversation is not a customer's.
    if (thread?.profile || (!thread && !state.born)) return
    const open = thread?.collection ?? thread?.proposal
    const status = thread?.collection ? (thread.collection.offers?.length ? 'offers_received' : 'contacting') : 'awaiting_approval'
    const version = Math.max(Date.now(), state.version + 1)
    const user = 'us_' + (await letters(this.me))
    const events = []
    state.born ??= version
    events.push({type: 'upsert', resource: 'users', version, record: {id: user, createdAt: state.born, status: 'active'}})
    if (open) {
      state.open ??= {id: 'rq_' + (await letters(this.me + ':' + state.seq++)), born: version}
      events.push({type: 'upsert', resource: 'requests', version, record: {id: state.open.id, userId: user, status, createdAt: state.open.born, updatedAt: version}})
    } else if (state.open) {
      events.push({type: 'delete', resource: 'requests', version, id: state.open.id})
      delete state.open
    }
    // This world has the one conversation, so all of it has been sent.
    for (const resource of ['requests', 'users']) events.push({type: 'coverage', resource, version, complete: true, since: 0})
    const reply = await this.events.fetch(new Request('https://admin-events/v1/events', {method: 'POST', body: JSON.stringify({events})}))
    const {results} = await reply.json()
    if (results.some((r) => r === 'rejected' || r === 'conflict')) throw new Error('stand-in refused: ' + results)
    state.version = version
    await this.kept.put('stand-in', state)
  }
}
`

// The WhatsApp Worker as it is. A probe reads what it stored; partners join through its own functions.
const whatsappScript = await tools.bundle({
  stdin: {
    resolveDir: whatsapp + '/server/wa',
    contents: `
      import worker, {PilotChat as Theirs} from './worker.ts'
      import {registry, validPartner} from './network.ts'
      class Real extends Theirs {
        constructor(state, env) { super(state, env); this.probed = state.storage }
        async fetch(request) {
          if (new URL(request.url).hostname === 'probe') {
            if (request.method === 'PUT') await this.probed.put('thread', await request.json())
            return Response.json(Object.fromEntries(await this.probed.list()))
          }
          return super.fetch(request)
        }
      }
      ${standIn ? STAND_IN : 'export class PilotChat extends Real {}'}
      export default { async fetch(request, env, ctx) {
        const url = new URL(request.url)
        const room = (number) => env.CHATS.idFromName([env.WABA_ID, env.PHONE_ID, number].join('/'))
        // As their own tests place a registered partner: its conversation holds the offer it is listed with.
        if (url.pathname === '/__join') {
          const {name, city, service, number} = await request.json()
          const expires = Date.now() + 3600000
          const partner = validPartner(new URLSearchParams({name, city, service, agree: 'yes'}), expires)
          const id = room(number)
          await env.CHATS.get(id).fetch('https://probe/', {method: 'PUT', body: JSON.stringify({
            pending: [], seen: [], history: [], expires, lastInbound: Math.floor(Date.now() / 1000),
            profile: {session: '', until: 0, number, invitations: [], active: partner},
          })})
          await registry(env, {op: 'join', candidate: {...partner, id: id.toString()}})
          return new Response()
        }
        if (url.pathname === '/__thread') {
          const id = room(url.searchParams.get('number'))
          return Response.json({id: id.toString(), ...(await (await env.CHATS.get(id).fetch('https://probe/')).json())})
        }
        return worker.fetch(request, env, ctx)
      } }
    `,
  },
})
const readerScript = await tools.bundle({ entryPoints: [server + 'directory-worker.ts'] })

const CUSTOMER = '966511111111'
const PARTNER = { name: 'ورشة وهمية سرية', city: 'الجبيل', service: 'سباكة', number: '966500000001' }
const NEED = 'أحتاج سباك في الجبيل وميزانيتي تسعمئة'
const settings = {
  ...theirs.vars, META_APP_SECRET: 'fixture-sign', WA_VERIFY_TOKEN: 'fixture-verify', WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai', OPENAI_MODEL: 'test', GRAPH_VERSION: 'v24.0', PILOT: 'on', PILOT_SENDERS: CUSTOMER + ',' + PARTNER.number,
  REPLY_MODE: 'assistant', PARTNER_NETWORK: 'on', TASKS_ORIGIN: 'https://pilot.example', INTELLIGENCE: 'off', ENABLE_MEDIA: 'off',
}

/** The partner directory has its own check (ops/admin); here only what the event source feeds. */
const SERVED = ['requests', 'users']
const sent = []
/** The only two places the WhatsApp Worker speaks to, both answered here. */
async function outside(request) {
  const url = new URL(request.url)
  if (url.host === 'graph.facebook.com') {
    sent.push(await request.json())
    return Response.json({ messages: [{ id: 'wamid.' + sent.length }] })
  }
  if (url.host !== 'api.openai.com') return noNetwork()
  const format = (await request.json()).text?.format?.name
  const text = format === 'concierge'
    ? JSON.stringify({ service: PARTNER.service, city: PARTNER.city, role: 'quotes', language: 'ar', reply: '', publicQuery: `${PARTNER.service} في ${PARTNER.city}` })
    : '{"matches":[0]}'
  return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] })
}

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
    {
      name: theirs.name, modules: true, script: whatsappScript, compatibilityDate: theirs.compatibility_date,
      outboundService: outside, durableObjects: { CHATS: { className: 'PilotChat', useSQLite: true } },
      // As the contract declares it, for their producer or for the stand-in.
      serviceBindings: built || standIn ? { ADMIN_EVENTS: { name: mine.name, entrypoint: 'AdminEvents' } } : {},
      bindings: settings,
    },
  ],
})

const until = async (check, what) => {
  for (let i = 0; i < 300; i++) {
    const value = await check()
    if (value) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('Timed out: ' + what)
}

try {
  const secrets = [CUSTOMER, PARTNER.number, NEED, 'ميزانيتي', PARTNER.name, 'fixture-']
  const { api, cut } = await signedIn(mf, owner, secrets)
  const wa = await mf.getWorker(theirs.name)
  const thread = async () => (await wa.fetch('https://pilot.example/__thread?number=' + CUSTOMER)).json()
  let messages = 0
  /** A signed WhatsApp text, as Meta delivers it. */
  const say = async (text) => {
    const message = { from: CUSTOMER, id: 'in.' + ++messages, type: 'text', timestamp: String(Math.floor(Date.now() / 1000)), text: { body: text } }
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: theirs.vars.WABA_ID, changes: [{ field: 'messages', value: { metadata: { phone_number_id: theirs.vars.PHONE_ID }, messages: [message] } }] }],
    })
    const before = sent.length
    const reply = await wa.fetch('https://pilot.example/webhook', {
      method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', settings.META_APP_SECRET).update(body).digest('hex') },
    })
    assert.equal(reply.status, 200)
    await until(async () => sent.length > before && !(await thread()).thread?.pending.length, 'an answer to ' + text)
  }

  await assertNothingShown(api, 'not_connected', 'rq_' + 'a'.repeat(24), SERVED)
  assert.equal((await wa.fetch('https://pilot.example/__join', { method: 'POST', body: JSON.stringify(PARTNER) })).status, 200)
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

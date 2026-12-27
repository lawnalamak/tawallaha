// What the checks that drive WhatsApp share: the real Worker of an intelligence-engine checkout, as it is, with a probe
// that reads what it stored; signed messages into its webhook; and the stand-in producer used while it has none. Only
// the model's answer and Meta are faked. The customers, the partner and the messages are invented and nothing leaves.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { noNetwork } from './workerd-kit.mjs'

/** A producer is code that uses the binding, not a mention of it in a comment or a test. */
export async function uses(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory() ? await uses(path)
      : /(?<!\.test)\.[cm]?[jt]s$/.test(entry.name) &&
        /\bADMIN_EVENTS\b/.test((await readFile(path, 'utf8')).replace(/\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*$/gm, '')))
      return true
  }
  return false
}
export const PARTNER = { name: 'ورشة وهمية سرية', city: 'الجبيل', service: 'سباكة', number: '966500000001' }
export const NEED = 'أحتاج سباك في الجبيل وميزانيتي تسعمئة'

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
    // As READ_BINDING.md, §4, reads the stored record.
    const offers = thread?.collection?.offers?.filter((o) => !o.withdrawn).length ?? 0
    const status = !thread?.collection ? 'awaiting_approval' : offers ? 'offers_received'
      : thread.collection.invites?.some((i) => i.state !== 'pending') ? 'awaiting_partner' : 'contacting'
    const version = Math.max(Date.now(), state.version + 1)
    const user = 'us_' + (await letters(this.me))
    const events = []
    state.born ??= version
    events.push({type: 'upsert', resource: 'users', version, record: {id: user, createdAt: state.born, status: 'active'}})
    if (open) {
      state.open ??= {id: 'rq_' + (await letters(this.me + ':' + state.seq++)), born: version}
      events.push({type: 'upsert', resource: 'requests', version, record: {id: state.open.id, userId: user, status, offersCount: offers, createdAt: state.open.born, updatedAt: version}})
    } else if (state.open) {
      events.push({type: 'delete', resource: 'requests', version, id: state.open.id})
      delete state.open
    }
    // Each event is sent as it happens and here nothing is lost on the way, so all of it has been sent.
    for (const resource of ['requests', 'users']) events.push({type: 'coverage', resource, version, complete: true, since: 0})
    const reply = await this.events.fetch(new Request('https://admin-events/v1/events', {method: 'POST', body: JSON.stringify({events})}))
    const {results} = await reply.json()
    if (results.some((r) => r === 'rejected' || r === 'conflict')) throw new Error('stand-in refused: ' + results)
    state.version = version
    await this.kept.put('stand-in', state)
  }
}
`

/**
 * The producer change EVENTS.md proposes, added here and nowhere else: each batch names its producer, derived as their
 * own ids are (their key, over their relay object's id). Their file is not touched.
 */
const PROPOSED = `
const derived = async (env) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_ID_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  const relay = env.CHATS.idFromName('admin-events/' + env.WABA_ID + '/' + env.PHONE_ID)
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('sr_' + relay))
  return 'sr_' + Array.from(new Uint8Array(mac, 0, 12), (b) => 'abcdefghijklmnop'[b >> 4] + 'abcdefghijklmnop'[b & 15]).join('')
}
const naming = (env) => ({...env, ADMIN_EVENTS: env.ADMIN_EVENTS && {
  fetch: async (url, init) => env.ADMIN_EVENTS.fetch(url, {...init, body: JSON.stringify({source: await derived(env), ...JSON.parse(init.body)})}),
}})
`

/**
 * The WhatsApp Worker of `checkout`. A probe reads what it stored; partners join through its own functions.
 * `proposed`: their producer with the proposed source line; without it, theirs as it is.
 */
export const whatsappScript = (tools, checkout, options = {}) =>
  tools.bundle({ stdin: { resolveDir: checkout + '/server/wa', contents: whatsappEntry(options) } })

/** The same, as source text: for a tool that bundles from a file, `from` is where their `server/wa/` is. */
export const whatsappEntry = ({ standIn = false, proposed = false, from = './' } = {}) => `
      import worker, {PilotChat as Theirs} from '${from}worker.ts'
      import {registry, validPartner} from '${from}network.ts'
      ${proposed ? PROPOSED : ''}
      class Real extends Theirs {
        constructor(state, env) { super(state, ${proposed ? 'naming(env)' : 'env'}); this.probed = state.storage }
        async fetch(request) {
          if (new URL(request.url).hostname === 'probe') {
            if (request.method === 'POST') for (const [k, v] of Object.entries(await request.json())) await this.probed.put(k, v)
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
        // Every stored key of a conversation written into this Worker's object for the same number: a move's copy.
        if (url.pathname === '/__copy') {
          const {number, entries} = await request.json()
          await env.CHATS.get(room(number)).fetch('https://probe/', {method: 'POST', body: JSON.stringify(entries)})
          return new Response()
        }
        // What the object that delivers to the console still holds.
        if (url.pathname === '/__outbox') {
          const id = env.CHATS.idFromName("admin-events/" + env.WABA_ID + "/" + env.PHONE_ID)
          return env.CHATS.get(id).fetch('https://probe/')
        }
        if (url.pathname === '/__thread') {
          const id = room(url.searchParams.get('number'))
          return Response.json({id: id.toString(), ...(await (await env.CHATS.get(id).fetch('https://probe/')).json())})
        }
        return worker.fetch(request, env, ctx)
      } }
    `

/** The events door of the reader named `name`, bound as the source `source` (SOURCE_BINDING.md). */
export const door = (name, source = 'isolated-whatsapp') => ({ name, entrypoint: 'AdminEvents', props: { source } })

/**
 * The Worker as Miniflare runs it, and the conversations with it. `events` names the reader whose events door the
 * Worker is given (or is a binding of its own), or nothing while it has no producer. `customers` are the numbers it
 * may answer.
 */
export function whatsapp({ theirs, script, events, customers, name = theirs.name, idKey = randomBytes(32).toString('hex') }) {
  const settings = {
    ...theirs.vars, META_APP_SECRET: 'fixture-sign', WA_VERIFY_TOKEN: 'fixture-verify', WA_ACCESS_TOKEN: 'fixture-wa',
    OPENAI_API_KEY: 'fixture-openai', OPENAI_MODEL: 'test', GRAPH_VERSION: 'v24.0', PILOT: 'on',
    PILOT_SENDERS: [...customers, PARTNER.number].join(), REPLY_MODE: 'assistant', PARTNER_NETWORK: 'on',
    TASKS_ORIGIN: 'https://pilot.example', INTELLIGENCE: 'off', ENABLE_MEDIA: 'off',
    // Theirs since TA-18, and off where unset: without it no invitation leaves. Here Meta is faked, so it is on.
    PARTNER_WHATSAPP_OUTREACH: 'on',
    // Their producer stays off without a key to derive ids with. This one is made for the run and never written down.
    ...(events && { ADMIN_ID_KEY: idKey }),
  }
  const sent = []
  /** The only two places the Worker speaks to, both answered here. */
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
  const definition = {
    name, modules: true, script, compatibilityDate: theirs.compatibility_date, outboundService: outside,
    durableObjects: { CHATS: { className: 'PilotChat', useSQLite: true } },
    // As the contract declares it, for their producer or for the stand-in.
    serviceBindings: events ? { ADMIN_EVENTS: typeof events === 'string' ? door(events) : events } : {},
    bindings: settings,
  }

  function talk(mf) {
    const worker = () => mf.getWorker(name)
    const thread = async (number) => (await (await worker()).fetch('https://pilot.example/__thread?number=' + number)).json()
    let messages = 0
    let second = 0
    /** A signed WhatsApp text, as Meta delivers it, and the wait for its answer. */
    const say = async (number, text) => {
      // Meta stamps whole seconds, and their code takes no reply stamped in the second of what it answers: nobody reads
      // a preview and approves it that fast. So each message here comes in a later second than the one before.
      while (Math.floor(Date.now() / 1000) <= second) await new Promise((resolve) => setTimeout(resolve, 50))
      second = Math.floor(Date.now() / 1000)
      const message = { from: number, id: `in.${name}.${++messages}`, type: 'text', timestamp: String(second), text: { body: text } }
      const body = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{ id: theirs.vars.WABA_ID, changes: [{ field: 'messages', value: { metadata: { phone_number_id: theirs.vars.PHONE_ID }, messages: [message] } }] }],
      })
      const answers = () => sent.filter((m) => m.to === number).length
      const before = answers()
      const reply = await (await worker()).fetch('https://pilot.example/webhook', {
        method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', settings.META_APP_SECRET).update(body).digest('hex') },
      })
      assert.equal(reply.status, 200)
      await until(async () => answers() > before && !(await thread(number)).thread?.pending.length, 'an answer to ' + text)
    }
    const join = async () =>
      assert.equal((await (await worker()).fetch('https://pilot.example/__join', { method: 'POST', body: JSON.stringify(PARTNER) })).status, 200)
    /** The partner answers its latest invitation with a price, on the page the invitation links to. */
    const offer = async (price) => {
      const link = await until(
        () => sent.filter((m) => m.to === PARTNER.number).map((m) => /https:\/\/pilot\.example\/bid\/[a-f0-9]{64}\/([a-f0-9]{32})/.exec(m.text?.body ?? '')).filter(Boolean).at(-1),
        'the invitation')
      const [url, ticket] = link
      const reply = await (await worker()).fetch(url, {
        method: 'POST', headers: { origin: settings.TASKS_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ price: String(price), name: 'ورشة وهمية', slot: 'بعد ساعتين', kind: 'total', currency: 'SAR', nonce: ticket, agree: 'yes' }).toString(),
      })
      assert.ok(reply.status < 300, 'their offer page refused the price: ' + reply.status)
    }
    const copy = async (number, entries) =>
      assert.equal((await (await worker()).fetch('https://pilot.example/__copy', { method: 'POST', body: JSON.stringify({ number, entries }) })).status, 200)
    const outbox = async () => (await (await worker()).fetch('https://pilot.example/__outbox')).json()
    return { say, thread, join, offer, copy, outbox }
  }
  return { definition, talk, sent, idKey: settings.ADMIN_ID_KEY }
}

export async function until(check, what) {
  for (let i = 0; i < 400; i++) {
    const value = await check()
    if (value) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('Timed out: ' + what)
}

/**
 * Stands between a producer and the events door. `down`: nothing arrives. `lost`: it arrives and the answer does not,
 * so the producer sends it again. It remembers every batch that reached the reader and what was answered.
 */
export const TAP = `
import {WorkerEntrypoint} from 'cloudflare:workers'
let mode = 'up', refused = 0
const delivered = []
const pass = async (env, body) => {
  // \`fixed\`: the same producer over a corrected binding, where one is given.
  const reply = await (mode === 'fixed' && env.FIXED ? env.FIXED : env.READER).fetch(new Request('https://admin-events/v1/events', {method: 'POST', body}))
  const text = await reply.text()
  delivered.push({events: JSON.parse(body).events, status: reply.status, ...JSON.parse(text || '{}')})
  return {status: reply.status, text}
}
export class Tap extends WorkerEntrypoint {
  async fetch(request) {
    const body = await request.text()
    if (mode === 'down') { refused++; return new Response(null, {status: 503}) }
    const {status, text} = await pass(this.env, body)
    return mode === 'lost' ? new Response(null, {status: 503}) : new Response(text, {status, headers: {'content-type': 'application/json'}})
  }
}
export default { async fetch(request, env) {
  const url = new URL(request.url)
  if (url.searchParams.has('mode')) mode = url.searchParams.get('mode')
  if (url.pathname === '/send') {
    const {status, text} = await pass(env, await request.text())
    return new Response(text, {status})
  }
  return Response.json({refused, delivered})
} }
`

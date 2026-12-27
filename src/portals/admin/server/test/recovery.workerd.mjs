// The reader after the event source was cut off from it, and events that arrive more than once, inside workerd on
// this machine: the real WhatsApp Worker and its producer → a tap on the events door → the isolated reader → the
// console. No counter may appear that nobody promised, and none may count a record twice.
//
//   node src/portals/admin/server/test/recovery.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
//
// Exit 0: recovered. 2: the checkout has no event producer. 1: a fault.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, truth, walk } from './parity-rules.mjs'
import { NEED, PARTNER, until, uses, whatsapp, whatsappScript } from './whatsapp-kit.mjs'
import { isolated, jsonc, noNetwork, numbers, signedIn, toolsIn } from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[0], 'usage: recovery.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}

/**
 * Stands between the producer and the events door. `down`: nothing arrives. `lost`: it arrives and the answer does
 * not, so the producer sends it again. It remembers every batch that reached the reader and what was answered.
 */
const TAP = `
import {WorkerEntrypoint} from 'cloudflare:workers'
let mode = 'up', refused = 0
const delivered = []
const pass = async (env, body) => {
  const reply = await env.READER.fetch(new Request('https://admin-events/v1/events', {method: 'POST', body}))
  const text = await reply.text()
  delivered.push({events: JSON.parse(body).events, results: JSON.parse(text).results})
  return text
}
export class Tap extends WorkerEntrypoint {
  async fetch(request) {
    const body = await request.text()
    if (mode === 'down') { refused++; return new Response(null, {status: 503}) }
    const text = await pass(this.env, body)
    return mode === 'lost' ? new Response(null, {status: 503}) : new Response(text, {headers: {'content-type': 'application/json'}})
  }
}
export default { async fetch(request, env) {
  const url = new URL(request.url)
  if (url.searchParams.has('mode')) mode = url.searchParams.get('mode')
  if (url.pathname === '/send') return new Response(await pass(env, await request.text()))
  return Response.json({refused, delivered})
} }
`

const CUSTOMERS = Array.from({ length: 4 }, (_, i) => `96651111130${i}`)
const [first, asking, during, lost] = CUSTOMERS
const stand = await isolated(tools)
const script = await whatsappScript(tools, checkout)
const source = whatsapp({
  theirs: await jsonc(checkout + '/wrangler.tawallaha.jsonc'), script, events: { name: 'tap', entrypoint: 'Tap' }, customers: CUSTOMERS,
})
const { owner, list: admin } = stand.workers()
const mf = new tools.Miniflare({
  workers: [
    ...admin,
    source.definition,
    {
      name: 'tap', modules: true, script: TAP, compatibilityDate: stand.reader.compatibility_date, outboundService: noNetwork,
      serviceBindings: { READER: { name: stand.reader.name, entrypoint: 'AdminEvents' } },
    },
  ],
})
try {
  const { api } = await signedIn(mf, owner, [...CUSTOMERS, PARTNER.number, PARTNER.name, NEED, 'ميزانيتي', 'fixture-', source.idKey])
  const chat = source.talk(mf)
  const tap = async (query = '', init) => (await (await mf.getWorker('tap')).fetch('https://tap/' + query, init)).json()
  const cleared = new Set()
  const stored = async () => truth(await Promise.all(CUSTOMERS.map(async (n) => ({ cleared: cleared.has(n), ...(await chat.thread(n)) }))))
  const approve = async (number) => {
    await chat.say(number, NEED)
    await chat.say(number, 'أرسل لهم')
  }
  const list = (resource) => async (query) => {
    const reply = await api('list/' + resource, query)
    assert.equal(reply.status, 200, `list/${resource}: ${JSON.stringify(reply.body)}`)
    return reply.body
  }
  const read = async () => {
    const requests = await walk(list('requests'), { pageSize: 2 })
    const byStatus = {}
    for (const status of new Set(requests.rows.map((r) => r.status)))
      byStatus[status] = await walk(list('requests'), { pageSize: 2, filters: { status } })
    return {
      requests, byStatus, ascending: await walk(list('requests'), { pageSize: 2, sort: 'createdAt', dir: 'asc' }),
      users: await walk(list('users'), { pageSize: 2 }), overview: (await api('snapshot?preset=month')).body,
    }
  }
  /** Both sides agree, within the producer's time to try again. */
  const agreed = async (what) => {
    const known = await stored()
    let differences = ['nothing was read']
    for (let i = 0; i < 120 && differences.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 500))
      if ((await api('list/requests', {})).status === 200) differences = compare(known, await read())
    }
    assert.deepEqual(differences, [], what)
  }
  /** Ids and statuses as listed, to see whether anything moved. */
  const state = async () => {
    const { requests, users } = await read()
    return JSON.stringify([requests.rows.map((r) => [r.id, r.status]), users.rows.map((r) => r.id)])
  }
  const silent = async (when) => assert.deepEqual(numbers((await api('snapshot')).body), [], 'a counter ' + when)

  await chat.join()
  await approve(first)
  await chat.say(asking, NEED)
  await agreed('before the cut')
  await silent('that no one promised')
  const before = await state()
  console.log('PASS before the cut the console lists what WhatsApp holds, as a part and with no counter')

  await tap('?mode=down')
  await approve(during)
  await chat.say(first, 'امسح المحادثة')
  cleared.add(first)
  await until(async () => (await tap()).refused > 0, 'the producer to be refused')
  assert.equal(await state(), before, 'something arrived through a cut link')
  await silent('during the cut')
  console.log('PASS while the source is cut off the console keeps what it had and invents nothing')

  await tap('?mode=up')
  await agreed('after the cut')
  await silent('after the cut')
  console.log('PASS the source is back: what happened meanwhile arrives, each record once, still with no counter')

  await tap('?mode=lost')
  await approve(lost)
  const repeated = async () => {
    const times = new Map()
    for (const { events } of (await tap()).delivered)
      for (const e of events) times.set(`${e.resource} ${e.record?.id ?? e.id} ${e.version}`, (times.get(`${e.resource} ${e.record?.id ?? e.id} ${e.version}`) ?? 0) + 1)
    return [...times.values()].some((n) => n > 1)
  }
  await until(repeated, 'the producer to send again what it had no answer for')
  await tap('?mode=up')
  await agreed('after answers were lost')
  await silent('after events arrived twice')
  console.log('PASS events the producer sent twice, having had no answer, are one record each and no counter')

  /** Every batch that ever arrived, newest first: nothing in it may change anything now. */
  const replay = async () => {
    const { delivered } = await tap()
    const results = []
    for (const { events } of [...delivered].reverse())
      results.push(...(await tap('send', { method: 'POST', body: JSON.stringify({ events }) })).results)
    assert.deepEqual(results.filter((r) => r !== 'duplicate' && r !== 'stale'), [], 'a replayed event changed something')
    return results.length
  }
  const held = await state()
  const count = await replay()
  assert.equal(await state(), held)
  await silent('after a replay')
  console.log(`PASS ${count} events replayed in reverse order change nothing and promise nothing`)

  // Only now, with this check's own promise, can the counters be seen: they must count each record once.
  const version = Date.now()
  const promise = await tap('send', {
    method: 'POST',
    body: JSON.stringify({ events: ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version, complete: true, since: 0 })) }),
  })
  assert.deepEqual(promise.results, ['applied', 'applied'])
  await agreed('the counters after all the repeats')
  const figures = JSON.stringify((await api('snapshot?preset=month')).body.figures)
  await replay()
  assert.equal(JSON.stringify((await api('snapshot?preset=month')).body.figures), figures, 'a replay moved a counter')
  console.log('PASS under this check\'s own promise of coverage the counters count each record once, replayed or not')
} finally {
  await mf.dispose()
}

// A move of WhatsApp from one account to another, inside workerd on this machine: the same Worker twice, each with
// storage of its own as in two accounts, the same secrets and customers, one console. The conversations are copied
// from the first to the second and go on there. The index must keep the first source's records as they are: count no
// one twice, let no record of the second overwrite one of the first, say why to the owner, and lose nothing.
//
//   node src/portals/admin/server/test/transfer.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
//
// Exit 0: held. 2: the checkout has no event producer. 1: a fault.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, truth, walk } from './parity-rules.mjs'
import { door, NEED, PARTNER, TAP, until, uses, whatsapp, whatsappScript } from './whatsapp-kit.mjs'
import { isolated, jsonc, noNetwork, numbers, signedIn, toolsIn } from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[0], 'usage: transfer.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}

const CUSTOMERS = Array.from({ length: 4 }, (_, i) => `96651111140${i}`)
const [asker, browsing, newcomer, later] = CUSTOMERS
const stand = await isolated(tools)
const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')
const script = await whatsappScript(tools, checkout)
// One key for both, as when secrets are carried over: only the storage differs, which is enough to rename everyone.
const idKey = randomBytes(32).toString('hex')
const account = (side) => whatsapp({
  theirs, script, idKey, customers: CUSTOMERS, name: `whatsapp-${side}`, events: { name: `tap-${side}`, entrypoint: 'Tap' },
})
const sources = { old: account('old'), moved: account('moved') }
const { owner, list: admin } = stand.workers()
const mf = new tools.Miniflare({
  workers: [
    ...admin,
    ...['old', 'moved'].flatMap((side) => [
      sources[side].definition,
      {
        name: `tap-${side}`, modules: true, script: TAP, compatibilityDate: stand.reader.compatibility_date, outboundService: noNetwork,
        serviceBindings: { READER: door(stand.reader.name, `whatsapp-${side}`) },
      },
    ]),
  ],
})

try {
  const secrets = [...CUSTOMERS, PARTNER.number, PARTNER.name, NEED, 'ميزانيتي', 'fixture-', idKey]
  const signed = await signedIn(mf, owner, secrets)
  const { api } = signed
  const old = sources.old.talk(mf)
  const moved = sources.moved.talk(mf)
  const tap = async (side, query = '', init) => {
    const reply = await (await mf.getWorker(`tap-${side}`)).fetch('https://tap/' + query, init)
    return { status: reply.status, ...(await reply.json()) }
  }
  const approve = async (chat, number) => {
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
  const cleared = new Set()
  /** What the first source's own storage holds. */
  const held = async () => truth(await Promise.all(CUSTOMERS.map(async (n) => ({ cleared: cleared.has(n), ...(await old.thread(n)) }))))
  const agreed = async (what) => {
    const known = await held()
    let differences = ['nothing was read']
    for (let i = 0; i < 120 && differences.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 500))
      if ((await api('list/requests', {})).status === 200) differences = compare(known, await read())
    }
    assert.deepEqual(differences, [], what)
  }
  /** Ids, statuses and who each request belongs to. */
  const state = async () => {
    const { requests, users } = await read()
    return JSON.stringify([requests.rows.map((r) => [r.id, r.status, r.userId]), users.rows.map((r) => r.id)])
  }
  const promise = async (side) => {
    const version = Date.now()
    return tap(side, 'send', {
      method: 'POST',
      body: JSON.stringify({ events: ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version, complete: true, since: 0 })) }),
    })
  }
  const figures = async () => numbers((await api('snapshot?preset=month')).body)

  await old.join()
  await approve(old, asker)
  await old.say(browsing, NEED)
  await agreed('before the move')
  assert.deepEqual((await promise('old')).results, ['applied', 'applied'])
  await agreed('with counters, before the move')
  assert.ok((await figures()).includes('requests'), 'the check can see a counter')
  const before = await state()
  console.log("PASS before the move the console counts the first source's records")

  // The move: every stored key of each conversation, written into the second Worker's object for the same number.
  // A conversation names others by object id, which differ there, so those are translated, as their rehearsal of a
  // transfer does (ops/rehearse.ts). The summary producer's own note of each conversation goes with it.
  await moved.join()
  const renamed = [[(await old.thread(PARTNER.number)).id, (await moved.thread(PARTNER.number)).id]]
  for (const number of [asker, browsing]) renamed.push([(await old.thread(number)).id, (await moved.thread(number)).id])
  for (const number of [asker, browsing]) {
    const { id: _, ...entries } = await old.thread(number)
    assert.ok(entries.admin, "no note of the producer's to carry over")
    await moved.copy(number, JSON.parse(renamed.reduce((text, [from, to]) => text.replaceAll(from, to), JSON.stringify(entries))))
  }
  await moved.say(asker, 'امسح المحادثة')
  await approve(moved, newcomer)
  const refusals = async () => (await tap('moved')).delivered
  await until(async () => (await refusals()).some((d) => d.events.some((e) => e.resource === 'requests')), 'the second source to send')
  const theirIds = (await tap('moved')).delivered.flatMap((d) => d.events.map((e) => e.record.id))
  const ourRows = JSON.parse(before)
  assert.ok(theirIds.some((id) => ourRows[0].some((r) => r[0] === id)), 'the copied request keeps its id, so it could have been overwritten')
  assert.equal(await state(), before, "the second source's records reached the console")
  // 409 and not 400: their producer keeps what meets the first and drops what meets the second.
  assert.ok((await refusals()).every((d) => d.status === 409 && d.refused === 'other'), 'the second source was not refused as another')
  assert.deepEqual(await figures(), [], 'a counter is shown while a source is being refused')
  const second = theirIds.filter((id) => !before.includes(id))
  assert.ok(second.length, 'the second source named people and requests otherwise')
  secrets.push(...second, 'whatsapp-moved')
  const told = (await api('list/users', {})).body.stopped
  assert.equal(told?.reason, 'other')
  console.log(`PASS after the move the second source is refused: ${JSON.parse(before)[1].length} people stay ${JSON.parse(before)[1].length}, no record is overwritten, no counter is shown, and the owner is told why`)

  const waiting = Object.keys(await moved.outbox()).filter((key) => key.startsWith('event/'))
  assert.ok(waiting.length, 'what was refused is gone from the second source')
  console.log(`PASS nothing is lost: the second source still holds ${waiting.length} events to send, and the first's records are untouched`)

  // The first source is cut off and comes back while the second goes on trying.
  await tap('old', '?mode=down')
  await approve(old, later)
  await until(async () => (await tap('old')).refused > 0, 'the first source to be refused by the cut')
  assert.equal(await state(), before)
  assert.deepEqual(await figures(), [])
  await tap('old', '?mode=up')
  await agreed("the first source's records after its return")
  assert.deepEqual(await figures(), [], 'a counter came back that nothing has vouched for since the refusal')
  console.log('PASS the first source cut off and back: its new records arrive once, and still no counter')

  // The wrong source is unplugged; only then can a promise from the first stand.
  await tap('moved', '?mode=down')
  assert.deepEqual((await promise('old')).results, ['applied', 'applied'])
  await agreed('the counters, of the first source alone')
  assert.ok((await figures()).includes('requests'))
  console.log("PASS with the second unplugged, the first vouches again and the counters are of its records alone")

  const counted = JSON.stringify((await api('snapshot?preset=month')).body.figures)
  const now = await state()
  for (const { events } of (await tap('old')).delivered.toReversed()) {
    const reply = await tap('old', 'send', { method: 'POST', body: JSON.stringify({ events }) })
    assert.deepEqual(reply.results.filter((r) => r !== 'duplicate' && r !== 'stale'), [], 'a repeat changed something')
  }
  assert.equal(await state(), now)
  assert.equal(JSON.stringify((await api('snapshot?preset=month')).body.figures), counted, 'a repeat moved a counter')
  await tap('moved', '?mode=up')
  for (const { events } of await refusals()) assert.equal((await tap('moved', 'send', { method: 'POST', body: JSON.stringify({ events }) })).status, 409)
  assert.equal(await state(), now, 'a repeat from the second source got in')
  assert.deepEqual(await figures(), [])
  console.log('PASS both sources repeat everything: the first changes nothing, the second is refused every time')
} finally {
  await mf.dispose()
}

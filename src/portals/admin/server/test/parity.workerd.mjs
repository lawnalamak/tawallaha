// Do the console's pages and counters agree with what the event source holds? Inside workerd on this machine, with
// the isolated settings in isolated/ (console and reader, no CHATS): several invented customers → the real WhatsApp
// Worker of the checkout given → its ADMIN_EVENTS binding → the index → the console, two records to a page. The truth
// is what `PilotChat` itself stored, read by a probe.
//
//   node src/portals/admin/server/test/parity.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
//
// The producer is intelligence-engine's own when its code has one. While it has none, the run says so and then tries
// the rest of the way with a stand-in, whose result is reported apart and never counts as theirs.
// A producer that promises no coverage gets no counters in the console. Its pages are compared as it sends them, and
// its counters under a promise this check makes itself; the run says which is which.
// Exit 0: their producer matched as it is. 2: not built, or no coverage promised. 1: they differ, or a check failed.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, truth, walk } from './parity-rules.mjs'
import { NEED, PARTNER, until, uses, whatsapp, whatsappScript } from './whatsapp-kit.mjs'
import { assertNothingShown, jsonc, noNetwork, ownerSetup, server, signedIn, toolsIn } from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[0], 'usage: parity.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')

const folder = server + 'test/isolated/'
const [site, reader] = await Promise.all([jsonc(folder + 'console.jsonc'), jsonc(folder + 'reader.jsonc')])
const [siteScript, readerScript] = await Promise.all([site, reader].map((file) => tools.bundle({ entryPoints: [resolve(folder, file.main)] })))

/** A Worker exactly as its settings file binds it. */
const worker = (file, script, { services = {}, bindings = {} } = {}) => ({
  name: file.name, modules: true, script, compatibilityDate: file.compatibility_date,
  compatibilityFlags: file.compatibility_flags, outboundService: noNetwork,
  durableObjects: Object.fromEntries(file.durable_objects.bindings.map((b) =>
    [b.name, { className: b.class_name, useSQLite: true, ...(b.script_name && { scriptName: b.script_name }) }])),
  serviceBindings: {
    ...Object.fromEntries((file.services ?? []).map((s) => [s.binding, { name: s.service, entrypoint: s.entrypoint }])), ...services,
  },
  bindings: { ...file.vars, ...bindings },
})

const SERVED = site.vars.ADMIN_SOURCE_SERVES.split(',')
const NOBODY = 'rq_' + 'a'.repeat(24)
/** Eight customers: enough for pages of two to have neighbours on both sides. */
const CUSTOMERS = Array.from({ length: 8 }, (_, i) => `96651111110${i}`)
const [priced, second, third, fourth, asking, waiting, leaving, late] = CUSTOMERS
const PAGE = 2

/** One deployment from nothing. Answers `matched`, `mismatch`, `not_built` or `partial`. */
async function run(events) {
  const script = await whatsappScript(tools, checkout, { standIn: events === 'stand-in' })
  const source = whatsapp({ theirs, script, events: events === 'none' ? undefined : reader.name, customers: CUSTOMERS })
  const { owner, bindings } = ownerSetup()
  const mf = new tools.Miniflare({
    workers: [
      worker(site, siteScript, { services: { ASSETS: () => new Response('console') }, bindings }),
      worker(reader, readerScript),
      source.definition,
      // This check's own hand on the events door, for the one promise below that the producer does not make.
      {
        name: 'promise', modules: true, compatibilityDate: reader.compatibility_date, outboundService: noNetwork,
        serviceBindings: { EVENTS: { name: reader.name, entrypoint: 'AdminEvents' } },
        script: 'export default { fetch: (request, env) => env.EVENTS.fetch(request) }',
      },
    ],
  })
  try {
    const secrets = [...CUSTOMERS, PARTNER.number, PARTNER.name, NEED, 'ميزانيتي', 'fixture-', ...(source.idKey ? [source.idKey] : [])]
    const { api } = await signedIn(mf, owner, secrets)
    const chat = source.talk(mf)
    const cleared = new Set()
    const stored = async () => {
      const conversations = await Promise.all(CUSTOMERS.map(async (number) => ({ number, cleared: cleared.has(number), ...(await chat.thread(number)) })))
      for (const { id, thread } of conversations) {
        const held = thread?.collection
        if (held) secrets.push(id, held.token, ...(held.invites ?? []).flatMap((i) => [i.id, i.key, i.provider]))
      }
      return truth(conversations)
    }
    const approve = async (number) => {
      await chat.say(number, NEED)
      await chat.say(number, 'أرسل لهم')
    }
    const clear = async (number) => {
      await chat.say(number, 'امسح المحادثة')
      cleared.add(number)
    }

    await assertNothingShown(api, 'not_connected', NOBODY, SERVED)
    await chat.join()
    await approve(priced)
    await chat.offer(150)
    for (const number of [second, third, fourth]) await approve(number)
    for (const number of [asking, waiting]) await chat.say(number, NEED)
    await approve(leaving)
    await clear(leaving)
    let known = await stored()
    const held = () => Object.values(known.requests).reduce((a, b) => a + b, 0)
    console.log(`     WhatsApp holds ${held()} requests for ${known.people} people: ${Object.entries(known.requests).map((e) => e.join(' ')).join(', ')}`)
    assert.ok(held() > 2 * PAGE && known.requests.offers_received && known.requests.awaiting_approval, 'the customers did not leave enough to compare')

    if (events === 'none') {
      await assertNothingShown(api, 'not_connected', NOBODY, SERVED)
      console.log('PASS with all of that stored and no producer, the console says not connected and shows no number')
      return 'not_built'
    }

    const list = (resource) => async (query) => {
      const reply = await api('list/' + resource, query)
      assert.equal(reply.status, 200, `list/${resource}: ${JSON.stringify(reply.body)}`)
      return reply.body
    }
    const read = async () => {
      const requests = await walk(list('requests'), { pageSize: PAGE })
      const byStatus = {}
      for (const status of new Set(requests.rows.map((r) => r.status)))
        byStatus[status] = await walk(list('requests'), { pageSize: PAGE, filters: { status } })
      return {
        requests, byStatus, ascending: await walk(list('requests'), { pageSize: PAGE, sort: 'createdAt', dir: 'asc' }),
        users: await walk(list('users'), { pageSize: PAGE }), overview: (await api('snapshot?preset=month')).body,
      }
    }
    /** A producer may deliver a while after the fact: agreement is waited for, and the last differences reported. */
    const agreement = async () => {
      let seen, differences
      // A producer that is refused at first tries again after thirty seconds.
      for (let i = 0; i < 90; i++) {
        const listed = await api('list/requests', {})
        if (listed.status === 200) {
          seen = await read()
          differences = compare(known, seen)
          if (!differences.length) break
        }
        await new Promise((r) => setTimeout(r, 500))
      }
      assert.ok(seen, 'nothing from the producer reached the console')
      return { seen, differences }
    }
    const report = (differences, passed) => {
      for (const difference of differences) console.log('FAIL', difference)
      if (!differences.length) console.log('PASS', passed)
      return differences.length
    }

    let first = await agreement()
    const partial = first.seen.requests.pages.some((p) => p.partial)
    const size = ({ seen }) => `${seen.requests.pages.length} pages of requests and ${seen.users.pages.length} of people, forward and back`
    let wrong = 0
    if (partial) {
      wrong += report(first.differences, `as the producer sends it: ${size(first)} agree with what is stored; it promises no coverage, so no counter is given`)
      // Without a promise there is no counter to compare. This check makes one itself, knowing that in this closed
      // world everything has arrived, to compare the counters built from the producer's events. It is not theirs.
      const version = Date.now()
      const promised = await (await mf.getWorker('promise')).fetch('https://admin-events/v1/events', {
        method: 'POST', body: JSON.stringify({ events: ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version, complete: true, since: 0 })) }),
      })
      assert.deepEqual((await promised.json()).results, ['applied', 'applied'])
      first = await agreement()
      wrong += report(first.differences, "with this check's own promise of coverage: every counter agrees with what is stored")
    } else wrong += report(first.differences, `${size(first)}, and every counter agree with what is stored`)
    // A figure the producer gives no field for is not compared, and says so.
    const absent = Object.entries(first.seen.overview.figures).filter(([, figure]) => figure.state === 'not_provided').map(([key]) => key)
    if (absent.length) console.log('     the producer gives no field for, so not compared:', absent.join(', '))

    // While someone is paging, one request is cleared and another arrives.
    const opened = await list('requests')({ pageSize: PAGE })
    await clear(fourth)
    await approve(late)
    known = await stored()
    const rest = []
    for (let cursor = opened.cursors.next; cursor; ) {
      const page = await list('requests')({ pageSize: PAGE, cursor })
      rest.push(...page.rows)
      cursor = page.cursors.next
    }
    const walked = [...opened.rows, ...rest].map((r) => r.id)
    const after = await agreement()
    const now = new Set(after.seen.requests.rows.map((r) => r.id))
    const lost = first.seen.requests.rows.map((r) => r.id).filter((id) => now.has(id) && !walked.includes(id))
    const moved = [
      ...(new Set(walked).size === walked.length ? [] : ['a walk in progress listed a record twice']),
      ...(lost.length ? [`a walk in progress missed ${lost.length} records that stayed`] : []),
      ...after.differences,
    ]
    wrong += report(moved, 'a request cleared and one arriving during a walk: none twice, none missed, and both sides agree again')
    return wrong ? 'mismatch' : partial ? 'partial' : 'matched'
  } finally {
    await mf.dispose()
  }
}

const RESULT = {
  matched: 'MATCHED', mismatch: 'MISMATCH', not_built: 'NOT BUILT',
  partial: 'PAGES MATCH, NO COUNTERS SHOWN: it promises no coverage (they match under this check\'s own promise)',
}
const attempt = async (events) => {
  try {
    return await run(events)
  } catch (error) {
    console.log('FAIL', error.message.split('\n')[0])
    return 'mismatch'
  }
}

const built = await uses(checkout + '/server')
console.log('PRODUCER (intelligence-engine\'s own)')
const own = await attempt(built ? 'theirs' : 'none')
console.log('  result:', RESULT[own])
console.log('STAND-IN (this repository\'s; says nothing about the producer above)')
const standIn = own === 'not_built' ? await attempt('stand-in') : undefined
console.log('  result:', standIn ? RESULT[standIn] : 'not run')
process.exitCode = own === 'mismatch' || standIn === 'mismatch' ? 1 : own === 'matched' ? 0 : 2

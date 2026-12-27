// The producer's identity, with the real WhatsApp Worker inside workerd on this machine: their producer as it is
// ("old") and with the source line EVENTS.md proposes ("new"), against a reader left as it is and a strict one;
// then one Worker's ADMIN_EVENTS line copied to another. What is refused stays with the producer.
//
//   node src/portals/admin/server/test/producer.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
//
// Exit 0: as described. 2: the checkout has no event producer. 1: a fault.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { precheck } from './source-rules.mjs'
import { door, TAP, uses, whatsapp, whatsappScript } from './whatsapp-kit.mjs'
import { consoleWithRoles, isolated, jsonc, noNetwork, numbers, signedIn, toolsIn, toldOwnerOnly } from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[0], 'usage: producer.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}

const CUSTOMER = '966511111150'
const stand = await isolated(tools)
const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')
const scripts = { old: await whatsappScript(tools, checkout), new: await whatsappScript(tools, checkout, { proposed: true }) }
const withRoles = await consoleWithRoles(tools)
const idKey = randomBytes(32).toString('hex')
/** A producer's identity comes from its own storage, which follows its Worker's name here as it does in an account. */
const A = 'whatsapp-a'
const B = 'whatsapp-b'
const bound = (source, producer) => {
  const binding = door(stand.reader.name, source)
  return { ...binding, props: { ...binding.props, ...(producer && { producer }) } }
}

/**
 * A fresh console and reader, and the senders: `{ name, kind, binding, fixed }`. `fixed` is the binding the tap moves
 * to when its owner corrects it.
 */
async function deployment({ strict = false, expected = A, senders }, run) {
  const { owner, list: [site, reader] } = stand.workers()
  const sources = Object.fromEntries(senders.map(({ name, kind }) =>
    [name, whatsapp({ theirs, script: scripts[kind], idKey, customers: [CUSTOMER], name, events: { name: `tap-${name}`, entrypoint: 'Tap' } })]))
  const mf = new tools.Miniflare({
    workers: [
      { ...site, script: withRoles },
      { ...reader, bindings: { ...reader.bindings, ...(strict && { ADMIN_SOURCE_CHECK: 'strict', ...(expected && { ADMIN_SOURCE_NAME: expected }) }) } },
      ...senders.flatMap(({ name, binding, fixed }) => [
        sources[name].definition,
        {
          name: `tap-${name}`, modules: true, script: TAP, compatibilityDate: stand.reader.compatibility_date, outboundService: noNetwork,
          serviceBindings: { READER: binding, ...(fixed && { FIXED: fixed }) },
        },
      ]),
    ],
  })
  try {
    const { api } = await signedIn(mf, owner, [CUSTOMER, 'fixture-', idKey])
    const tap = async (name, query = '') => (await (await mf.getWorker(`tap-${name}`)).fetch('https://tap/' + query)).json()
    /** Their producer waits longer after each refusal. */
    const eventually = async (check, what) => {
      for (let i = 0; i < 600; i++) {
        if (await check()) return
        await new Promise((r) => setTimeout(r, 100))
      }
      throw new Error('Timed out: ' + what)
    }
    const talk = (name) => sources[name].talk(mf)
    await run({
      api, mf, eventually,
      greet: (name) => talk(name).say(CUSTOMER, 'السلام عليكم'),
      fix: (name) => tap(name, '?mode=fixed'),
      tried: async (name) => (await tap(name)).delivered,
      people: async () => (await api('list/users', {})).body,
      /** What the sender still holds for the console. */
      held: async (name) => Object.keys(await talk(name).outbox()).filter((key) => key.startsWith('event/')),
      told: (reason) => toldOwnerOnly(mf, api, reason),
    })
  } finally {
    await mf.dispose()
  }
}

/** Refused at every try, nothing on the screens, and still with the sender to send again. */
async function refusedAndKept({ api, eventually, greet, tried, people, held }, name, reason) {
  await greet(name)
  await eventually(async () => (await tried(name)).length >= 2, `${name} to try again`)
  assert.ok((await tried(name)).every((d) => d.status === 409 && d.refused === reason), JSON.stringify(await tried(name)))
  assert.deepEqual((await people()).rows, [])
  assert.deepEqual(numbers((await api('snapshot')).body), [])
  assert.equal((await held(name)).length, 1, 'the refused event is no longer with its producer')
}

/** Taken once, and the sender has let go of it. */
async function imported({ eventually, people, held }, name, count = 1) {
  await eventually(async () => (await people()).rows.length === count && !(await held(name)).length, `${name} to be imported`)
}

for (const [kind, binding] of [['old', bound(A)], ['old', bound(A, `sr_${'a'.repeat(24)}`)], ['new', bound(A)]])
  await deployment({ senders: [{ name: A, kind, binding }] }, async (d) => {
    await d.greet(A)
    await imported(d, A)
    assert.equal((await d.people()).stopped, undefined)
    console.log(`PASS reader as it is, ${kind} producer, binding ${binding.props.producer ? 'declaring a producer' : 'declaring none'}: imported`)
  })

await deployment({ strict: true, senders: [{ name: A, kind: 'old', binding: bound(A) }] }, async (d) => {
  await refusedAndKept(d, A, 'missing')
  await d.told('missing')
  console.log('PASS strict reader, old producer: refused as "missing", nothing shown, the event kept; the owner alone is told')
})

/** What the owner is offered to declare, read once the reader has turned the new producer away. */
let identity
await deployment({ strict: true, senders: [{ name: A, kind: 'new', binding: bound(A) }] }, async (d) => {
  await refusedAndKept(d, A, 'unconfirmed')
  ;({ offered: identity } = await d.told('unconfirmed'))
  assert.match(identity, /^sr_[a-p]{24}$/)
  console.log('PASS strict reader, new producer, none declared: refused as "unconfirmed", the event kept; the owner alone is offered its identity')
})

await deployment({ strict: true, senders: [{ name: A, kind: 'new', binding: bound(A), fixed: bound(A, identity) }] }, async (d) => {
  await refusedAndKept(d, A, 'unconfirmed')
  assert.equal((await d.told('unconfirmed')).offered, identity, 'a producer is not named the same at every start')
  await d.fix(A)
  await imported(d, A)
  assert.equal((await d.tried(A)).filter((t) => t.status === 200).length, 1)
  console.log('PASS the owner declares that identity on the binding: the kept event arrives by itself, once')
})

await deployment({ strict: true, expected: null, senders: [{ name: A, kind: 'new', binding: bound(A, identity) }] }, async (d) => {
  await refusedAndKept(d, A, 'unset')
  await d.told('unset')
  console.log('PASS strict reader declaring no expected name: refused as "unset" even from a producer that says who it is')
})

// Worker B with Worker A's line copied, onto an index that has nothing yet: the case a source name alone lets through.
const copied = [{ name: B, kind: 'new', binding: bound(A, identity) }, { name: A, kind: 'new', binding: bound(A, identity) }]
for (const strict of [false, true])
  await deployment({ strict, senders: copied }, async (d) => {
    await refusedAndKept(d, B, 'mismatch')
    await d.greet(A)
    await imported(d, A)
    assert.ok((await d.tried(B)).every((t) => t.status === 409), 'the copy was taken')
    assert.equal((await d.held(B)).length, 1)
    await d.told('mismatch')
    console.log(`PASS ${strict ? 'strict reader' : 'reader as it is'}, copied line: the copy is refused as "mismatch" even on an empty index, the original imports, one customer is one person`)
  })

await deployment({ strict: true, senders: [{ name: B, kind: 'old', binding: bound(A, identity) }] }, async (d) => {
  await refusedAndKept(d, B, 'missing')
  console.log('PASS strict reader, copied line on an old producer: refused as "missing"')
})

const settings = (where, name) => ({
  where, config: { name, account_id: '15df', services: [{ binding: 'ADMIN_EVENTS', entrypoint: 'AdminEvents', props: bound(A, identity).props }] },
})
assert.deepEqual(precheck([settings('a', A), settings('b', B)]).findings.map((f) => f.code).sort(), ['duplicate', 'producer_duplicate'])
console.log('PASS the pre-deployment check refuses the copied line on both counts')

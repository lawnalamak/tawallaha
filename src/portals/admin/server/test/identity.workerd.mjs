// The source name on the events door, at run time, with the real WhatsApp Worker and its producer, inside workerd on
// this machine: a binding with no name; the same Worker once its binding is corrected; a second Worker under another
// name, trying again and again; and a second Worker under the first one's name, which shows where run-time detection
// ends and why source-precheck.mjs has to run before a deployment.
//
//   node src/portals/admin/server/test/identity.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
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
assert.ok(positionals[0], 'usage: identity.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}

const CUSTOMER = '966511111150'
const stand = await isolated(tools)
const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')
const script = await whatsappScript(tools, checkout)
const idKey = randomBytes(32).toString('hex')
/** The same Worker three times over, each with storage of its own; the names are what their bindings declare. */
const NAMES = { first: 'whatsapp-a', second: 'whatsapp-b', copied: 'whatsapp-a' }
const sources = Object.fromEntries(Object.keys(NAMES).map((side) =>
  [side, whatsapp({ theirs, script, idKey, customers: [CUSTOMER], name: side, events: { name: `tap-${side}`, entrypoint: 'Tap' } })]))
const { owner, list: [site, reader] } = stand.workers()
const withRoles = await consoleWithRoles(tools)
const mf = new tools.Miniflare({
  workers: [
    { ...site, script: withRoles },
    reader,
    ...Object.keys(NAMES).flatMap((side) => [
      sources[side].definition,
      {
        name: `tap-${side}`, modules: true, script: TAP, compatibilityDate: stand.reader.compatibility_date, outboundService: noNetwork,
        // The first is deployed with no name, then corrected.
        serviceBindings: side === 'first'
          ? { READER: { name: stand.reader.name, entrypoint: 'AdminEvents' }, FIXED: door(stand.reader.name, NAMES.first) }
          : { READER: door(stand.reader.name, NAMES[side]) },
      },
    ]),
  ],
})

try {
  const { api } = await signedIn(mf, owner, [CUSTOMER, 'fixture-', idKey])
  const tap = async (side, query = '') => (await (await mf.getWorker(`tap-${side}`)).fetch('https://tap/' + query)).json()
  const greet = (side) => sources[side].talk(mf).say(CUSTOMER, 'السلام عليكم')
  /** Their producer waits longer after each refusal. */
  const eventually = async (check, what) => {
    for (let i = 0; i < 600; i++) {
      if (await check()) return
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('Timed out: ' + what)
  }
  const tried = async (side) => (await tap(side)).delivered
  const people = async () => (await api('list/users', {})).body
  const told = (reason) => toldOwnerOnly(mf, api, reason)

  await greet('first')
  await eventually(async () => (await tried('first')).length > 0, 'the first batch')
  assert.ok((await tried('first')).every((d) => d.status === 409 && d.refused === 'undeclared'))
  assert.deepEqual((await people()).rows, [])
  assert.deepEqual(numbers((await api('snapshot')).body), [])
  await told('undeclared')
  console.log('PASS a binding with no name imports nothing; the owner alone is told why, and no number is shown')

  await tap('first', '?mode=fixed')
  await eventually(async () => (await people()).rows.length === 1, 'the kept events to arrive over the corrected binding')
  const taken = (await tried('first')).filter((d) => d.status === 200)
  assert.equal((await people()).rows.length, 1)
  console.log(`PASS the binding corrected, the producer sends again by itself what it kept (${taken[0].events.length} event), once`)
  const [{ id: known }] = (await people()).rows

  await greet('second')
  await eventually(async () => (await tried('second')).length >= 2, 'the second Worker to try again')
  assert.ok((await tried('second')).every((d) => d.status === 409 && d.refused === 'other'), 'another name was taken')
  assert.deepEqual((await people()).rows.map((r) => r.id), [known])
  await told('other')
  console.log(`PASS a second Worker under another name is refused at each of ${(await tried('second')).length} tries, never taken by itself; the owner alone is told`)

  await greet('copied')
  await eventually(async () => (await people()).rows.length === 2, "the copy to be taken for the first")
  console.log('PASS the limit, shown: a Worker bound under a copied name is taken for the same source, and one customer is now two people')
  const settings = (where, name, source) => ({
    where, config: { name, account_id: '15df', services: [{ binding: 'ADMIN_EVENTS', entrypoint: 'AdminEvents', props: { source } }] },
  })
  assert.deepEqual(precheck([settings('a', 'first', NAMES.first), settings('b', 'copied', NAMES.copied)]).findings.map((f) => f.code), ['duplicate'])
  console.log('PASS the pre-deployment check refuses that pair of settings')
} finally {
  await mf.dispose()
}

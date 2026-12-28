// The console's five languages against what the other two sides use, inside workerd on this machine: the individuals
// app's own list, and the real WhatsApp Worker → its producer → the index → the console's language filter.
// Customers and greetings are invented and nothing leaves.
//
//   node src/portals/admin/server/test/languages.workerd.mjs <intelligence-engine checkout> <personal app checkout>
//        [--tools <folder>]
//
// Exit 0: both agree. 2: the checkout has no event producer. 1: they differ, or a check failed.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { uses, whatsapp, whatsappScript, until } from './whatsapp-kit.mjs'
import { isolated, jsonc, server, signedIn, toolsIn } from './workerd-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[1], 'usage: languages.workerd.mjs <intelligence-engine checkout> <personal app checkout> [--tools …]')
const [checkout, app] = positionals.map((path) => resolve(path))
const tools = toolsIn(options.tools)

const load = async (path) =>
  import('data:text/javascript,' + encodeURIComponent(await tools.bundle({ entryPoints: [path], platform: 'neutral' })))
const { LANGUAGES, languageOf } = await load(server + '../../../../shared/contracts/admin/languages.ts')

const theirs = await load(app + '/src/portals/personal/i18n/index.ts')
assert.deepEqual(
  Object.entries(theirs.LANGUAGES).map(([code, { label }]) => [code, label]), Object.entries(LANGUAGES),
  'the individuals app names its languages otherwise')
console.log('PASS the individuals app has the same five codes under the same names')

if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}

/** A greeting each, as their own welcome reads it. No model is asked for these. */
const GREETINGS = ['السلام عليكم', 'hello', 'السلام علیکم', 'नमस्ते', 'হ্যালো', 'namaste']
const customers = GREETINGS.map((_, i) => `96651111120${i}`)
const stand = await isolated(tools)
const script = await whatsappScript(tools, checkout)
const source = whatsapp({ theirs: await jsonc(checkout + '/wrangler.tawallaha.jsonc'), script, events: stand.reader.name, customers })
const { owner, list } = stand.workers()
const mf = new tools.Miniflare({ workers: [...list, source.definition] })
try {
  const { api } = await signedIn(mf, owner, [...customers, ...GREETINGS, 'fixture-', source.idKey])
  const chat = source.talk(mf)
  const stored = []
  for (const [i, number] of customers.entries()) {
    await chat.say(number, GREETINGS[i])
    stored.push((await chat.thread(number)).thread.language)
  }
  assert.deepEqual([...new Set(stored.map(languageOf))].sort(), Object.keys(LANGUAGES).sort(), `their Worker stored ${stored}`)
  console.log('PASS their Worker stores, for a greeting in each:', stored.join(', '))

  const listed = async (filters) => {
    const reply = await api('list/users', { filters, pageSize: 50 })
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body.rows.map((r) => r.language).sort()
  }
  await until(async () => (await api('list/users', {})).body.rows?.length === customers.length, 'every person in the console')
  assert.deepEqual(await listed({}), [...stored].sort(), 'the producer changed a code on the way')
  for (const code of Object.keys(LANGUAGES))
    assert.deepEqual(await listed({ language: code }), stored.filter((tag) => languageOf(tag) === code).sort(), code)
  console.log('PASS each of the five finds its people in the console, a Latin-letters tag with its language, unchanged')
} finally {
  await mf.dispose()
}

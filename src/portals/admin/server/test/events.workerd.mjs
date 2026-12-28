// ADMIN_EVENTS wired as a deployment would wire it, from settings files. intelligence-engine's own WhatsApp Worker
// (their code, untouched) and this repository's reader run with the binding line SOURCE_BINDING.md documents, written
// into temporary copies of their settings files. wrangler reads those copies (a dry run: nothing is sent), what it
// would upload is what runs here on this machine, and correcting the line is a redeploy over the same storage. Only
// the model's answer and Meta are faked; the customers and messages are invented and nothing leaves.
//
// This is not a readiness check: it passes whether or not any file that is deployed declares the door. That is for
// source.workerd.mjs, source-precheck.mjs and staging-check.mjs to say, and they read none of these temporary files.
//
//   node src/portals/admin/server/test/events.workerd.mjs <intelligence-engine checkout> [--tools <folder>]
//
// Exit 0: as described. 2: the checkout has no event producer. 1: a fault.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { precheck } from './source-rules.mjs'
import { parseJsonc } from './staging-rules.mjs'
import { NEED, PARTNER, uses, whatsapp, whatsappEntry } from './whatsapp-kit.mjs'
import { consoleWithRoles, indexTold, isolated, jsonc, server, signedIn, toldOwnerOnly, toolsIn } from './workerd-kit.mjs'
import { upload, wranglerIn } from './wrangler-kit.mjs'

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { tools: { type: 'string' } } })
assert.ok(positionals[0], 'usage: events.workerd.mjs <intelligence-engine checkout> [--tools …]')
const checkout = resolve(positionals[0])
const tools = toolsIn(options.tools)
if (!(await uses(checkout + '/server'))) {
  console.log('BLOCKED NOT BUILT: no code of the checkout uses ADMIN_EVENTS, so it has no event producer')
  process.exit(2)
}
const wrangler = wranglerIn(options.tools)
const version = await wrangler.version()
const manifest = existsSync(checkout + '/package.json') ? await jsonc(checkout + '/package.json') : {}
const pinned = manifest.devDependencies?.wrangler ?? manifest.dependencies?.wrangler
if (pinned) assert.equal(version, pinned, 'not the wrangler their package.json pins')
console.log(`wrangler ${version}${pinned ? ', the version their package.json pins' : ' (the checkout has no package.json to compare)'}`)

/** One digest of every file of the checkout, to show afterwards that none was touched. */
async function digest(folder, hash = createHash('sha256')) {
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'node_modules') continue
    const path = join(folder, entry.name)
    if (entry.isDirectory()) await digest(path, hash)
    else hash.update(path).update(await readFile(path))
  }
  return hash
}
const untouched = (await digest(checkout)).digest('hex')

const theirs = await jsonc(checkout + '/wrangler.tawallaha.jsonc')
const readerFile = await jsonc(server + '../wrangler.admin-read.events.jsonc')
const stand = await isolated(tools)
const withRoles = await consoleWithRoles(tools)
const READER = stand.reader.name
const PRODUCER = 'tawallaha-wa-events-test'

// The line as the owner is told to write it; only the service is renamed, to the reader of this run.
const guide = await readFile(server + '../../../../docs/portals/admin/SOURCE_BINDING.md', 'utf8')
const written = /```jsonc\n("services": \[\{ "binding": "ADMIN_EVENTS"[\s\S]*?)\n```/.exec(guide)
assert.ok(written, 'SOURCE_BINDING.md no longer shows the ADMIN_EVENTS line')
const [documented] = parseJsonc(`{${written[1]}}`).services
assert.equal(documented.service, readerFile.name, 'the documented line leads to another reader')
const line = { ...documented, service: READER }
// And the name the owner is told to declare on the reader, which no producer's settings can give.
const said = /```jsonc\n("vars": \{ "ADMIN_SOURCE_NAME"[\s\S]*?)\n```/.exec(guide)
assert.ok(said, 'SOURCE_BINDING.md does not show the name the reader declares')
const expects = parseJsonc(`{${said[1]}}`).vars
assert.equal(expects.ADMIN_SOURCE_NAME, documented.props.source, 'the guide declares one name and binds another')
// And the recovery as written: a second index, with the same expected name.
const recovers = /```jsonc\n("vars": \{ "ADMIN_INDEX_NAME"[\s\S]*?)\n```/.exec(guide)
assert.ok(recovers, 'SOURCE_BINDING.md does not show the recovery settings')
const recovery = parseJsonc(`{${recovers[1]}}`).vars
assert.equal(recovery.ADMIN_SOURCE_NAME, documented.props.source)
const LINES = {
  right: line,
  wrong: { ...line, props: { source: documented.props.source + '-old' } },
  unnamed: { ...line, props: undefined },
  typo: { ...line, props: { source: documented.props.source.slice(0, -1) } },
}

const temp = await mkdtemp(join(tmpdir(), 'tawallaha-events-'))
/** A settings file and its entry, written for this run only, and what wrangler would upload from it. */
async function settingsFile(label, config) {
  const folder = join(temp, label)
  await mkdir(folder)
  await writeFile(join(folder, 'wrangler.jsonc'), JSON.stringify(config, null, 2))
  await writeFile(join(folder, 'entry.mjs'), config.entry)
  return upload(wrangler, join(folder, 'wrangler.jsonc'), folder)
}

/** The reader's own classes; a note of what reaches its events door and what it answers is all that is added. */
const READER_ENTRY = `
import worker, {AdminIndex, AdminRead, AdminEvents as Real} from ${JSON.stringify(server + 'directory-worker.ts')}
const seen = []
export {AdminIndex, AdminRead}
export class AdminEvents extends Real {
  async fetch(request) {
    const {events} = await request.clone().json()
    const reply = await super.fetch(request)
    seen.push({events: events.map((e) => [e.resource + '/' + (e.record?.id ?? e.id), e.version]), status: reply.status, ...(await reply.clone().json())})
    return reply
  }
}
export default {fetch: (request, env, ctx) => new URL(request.url).hostname === 'log' ? Response.json(seen) : worker.fetch(request, env, ctx)}
`

/** The same reader, except in what it answers when the console asks which index it reads. */
const answeringIndex = (answer) => READER_ENTRY
  .replace('AdminRead, AdminEvents as Real', 'AdminRead as Reading, AdminEvents as Real')
  .replace('export {AdminIndex, AdminRead}', `export {AdminIndex}
export class AdminRead extends Reading {
  fetch(request) { return new URL(request.url).pathname === '/v1/index' ? ${answer} : super.fetch(request) }
}`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Their producer waits longer after each refusal. */
async function eventually(check, what) {
  for (let i = 0; i < 900; i++) {
    if (await check()) return
    await sleep(100)
  }
  throw new Error('Timed out: ' + what)
}

/** Every batch was taken, and no record arrived twice in the same version. Answers the records that arrived. */
function takenOnce(log, what) {
  assert.ok(log.length, what + ': nothing arrived')
  assert.ok(log.every((d) => d.status === 200 && d.results.every((r) => r === 'applied')), what + ': ' + JSON.stringify(log))
  const arrived = log.flatMap((d) => d.events.map(([key, v]) => `${key}@${v}`))
  assert.equal(new Set(arrived).size, arrived.length, what + ': delivered twice: ' + arrived)
  return [...new Set(log.flatMap((d) => d.events.map(([key]) => key)))].sort()
}
const refusedAs = (log, reason) =>
  assert.ok(log.every((d) => d.status === 409 && d.refused === reason), JSON.stringify(log))

try {
  const reader = await settingsFile('reader', {
    ...readerFile, name: READER, main: './entry.mjs', entry: READER_ENTRY,
  })
  const named = await settingsFile('reader-named', {
    ...readerFile, name: READER, main: './entry.mjs', entry: READER_ENTRY, vars: { ...readerFile.vars, ...expects },
  })
  assert.equal(named.worker.bindings.ADMIN_SOURCE_NAME, documented.props.source)
  const separate = await settingsFile('reader-separate', {
    ...readerFile, name: READER, main: './entry.mjs', entry: READER_ENTRY, vars: { ...readerFile.vars, ...recovery },
  })
  assert.equal(separate.worker.bindings.ADMIN_INDEX_NAME, recovery.ADMIN_INDEX_NAME)
  // Readers the console cannot learn the index from: one from before the question, one too slow, one set wrongly.
  const unsaid = {
    older: await settingsFile('reader-older', {
      ...readerFile, name: READER, main: './entry.mjs', entry: answeringIndex('new Response(null, {status: 404})'),
    }),
    slow: await settingsFile('reader-slow', {
      ...readerFile, name: READER, main: './entry.mjs', entry: answeringIndex('new Promise((r) => setTimeout(() => r(Response.json({separate: false})), 8000))'),
    }),
  }
  const misset = await settingsFile('reader-misset', {
    ...readerFile, name: READER, main: './entry.mjs', entry: READER_ENTRY, vars: { ...readerFile.vars, ADMIN_INDEX_NAME: 'Not Valid' },
  })
  const { account_id: _, ...copy } = theirs
  const producers = {}
  for (const [label, binding] of Object.entries(LINES)) {
    producers[label] = await settingsFile(label, {
      ...copy, name: PRODUCER, main: './entry.mjs', workers_dev: false, services: [binding],
      // Their one package, taken from the tools' folder as the other checks take it: a checkout here has no packages.
      alias: { zod: tools.modules + '/zod' },
      entry: whatsappEntry({ from: checkout + '/server/wa/' }),
    })
    const sent = producers[label].bindings.filter((b) => b.type === 'service')
    assert.deepEqual(sent, [{ name: 'ADMIN_EVENTS', type: 'service', service: READER, entrypoint: 'AdminEvents', ...(binding.props && { props: binding.props }) }])
  }
  console.log(`PASS wrangler reads the documented line from a temporary copy of their settings and uploads it with its source "${documented.props.source}"`)

  /** A console, the reader and their Worker, each from its settings; `deploy` puts another line on their Worker. */
  async function deployment(first, run, readerAs = reader) {
    const { owner, list: [site] } = stand.workers()
    const source = whatsapp({ theirs, script: '', events: READER, customers: ['966511111160', '966511111161'], name: PRODUCER })
    const workers = (label, settings) => [
      { ...site, script: withRoles },
      { name: READER, ...settings.worker },
      {
        ...source.definition, ...producers[label].worker, outboundService: source.definition.outboundService,
        bindings: { ...producers[label].worker.bindings, ...source.definition.bindings },
      },
    ]
    const mf = new tools.Miniflare({ workers: workers(first, readerAs) })
    try {
      const [a, b] = ['966511111160', '966511111161']
      const { api } = await signedIn(mf, owner, [a, b, PARTNER.number, NEED, 'fixture-', source.idKey])
      const chat = source.talk(mf)
      await run({
        join: chat.join,
        say: chat.say,
        a,
        b,
        deploy: (label, settings = readerAs) => mf.setOptions({ workers: workers(label, settings) }),
        /** What has reached the events door since the last deployment. */
        log: async () => (await (await mf.getWorker(READER)).fetch('https://log/')).json(),
        /** What their Worker still holds for the console. */
        held: async () => Object.keys(await chat.outbox()).filter((k) => k.startsWith('event/')).map((k) => k.slice(6)).sort(),
        rows: async () => {
          // A list with nothing behind it yet has no rows at all, which is nothing to show either.
          const lists = await Promise.all(['requests', 'users'].map((name) => api('list/' + name, {})))
          return lists.flatMap(({ body }, i) => (body.rows ?? []).map((r) => ({ key: `${['requests', 'users'][i]}/${r.id}`, status: r.status })))
            .sort((x, y) => x.key.localeCompare(y.key))
        },
        stopped: async () => (await api('list/users', {})).body.stopped?.reason,
        page: async () => (await api('list/users', {})).body,
        /** What each role is answered about the index in use. */
        index: () => indexTold(mf, api),
        /** The owner's notice, checked as given to no other role. */
        told: (reason, never) => toldOwnerOnly(mf, api, reason, never),
      })
    } finally {
      await mf.dispose()
    }
  }
  const keys = (rows) => rows.map((r) => r.key)
  const nothing = { general_manager: {}, support: {}, viewer: {}, owner: {} }
  const onSeparate = { ...nothing, owner: { separate: recovery.ADMIN_INDEX_NAME } }
  const onUnverified = { ...nothing, owner: { unverified: true } }

  await deployment('right', async (d) => {
    await d.join()
    await d.say(d.a, NEED)
    await d.say(d.a, 'أرسل لهم')
    await eventually(async () => (await d.rows()).length === 2 && !(await d.held()).length, 'the first request and person')
    await sleep(7000) // Past their first retry interval: nothing is sent again.
    const before = await d.rows()
    assert.deepEqual(takenOnce(await d.log(), 'the right line'), keys(before))
    console.log('PASS the right line: one request and one person reach the console, every version taken once and nothing sent again')

    await d.deploy('wrong')
    await d.say(d.a, 'امسح المحادثة')
    await d.say(d.b, NEED)
    await eventually(async () =>
      (await d.log()).length >= 2 && (await d.held()).filter((k) => k.startsWith('requests/')).length === 2, 'two refused tries')
    refusedAs(await d.log(), 'other')
    assert.deepEqual(await d.rows(), before, 'a refused source changed what the console holds')
    assert.equal(await d.stopped(), 'other')
    const waiting = await d.held()
    console.log(`PASS a wrong source on the line: refused as "other", the console unchanged, ${waiting.length} records held by their Worker`)

    await d.deploy('right') // The correction, and no new message: what is held must come by itself.
    await eventually(async () => !(await d.held()).length, 'the held records after the correction')
    await sleep(7000)
    assert.deepEqual(takenOnce(await d.log(), 'after the correction'), waiting, 'what arrived is not what was held')
    const after = await d.rows()
    assert.equal(new Set(keys(after)).size, after.length, 'a record is listed twice')
    assert.deepEqual(keys(after), [...new Set([...keys(before), ...waiting])].sort(), 'a record was lost or added')
    const [first] = before.filter((r) => r.key.startsWith('requests/'))
    assert.equal(after.find((r) => r.key === first.key).status, 'cancelled', 'the change made while refused is missing')
    console.log('PASS the line corrected: every held record arrives once by itself; nothing lost, nothing doubled, and the cancelled request is cancelled')
  })

  await deployment('unnamed', async (d) => {
    await d.say(d.a, NEED)
    await eventually(async () => (await d.log()).length >= 2, 'two refused tries')
    refusedAs(await d.log(), 'undeclared')
    assert.deepEqual(await d.rows(), [])
    const waiting = await d.held()
    assert.equal(waiting.length, 2)
    await d.deploy('right')
    await eventually(async () => !(await d.held()).length, 'the held records after the correction')
    await sleep(7000)
    assert.deepEqual(takenOnce(await d.log(), 'after naming the source'), waiting)
    assert.deepEqual(keys(await d.rows()), waiting)
    console.log('PASS a line with no source, from the first day: refused as "undeclared" with nothing shown; named, the records arrive once')
  })

  await deployment('typo', async (d) => {
    await d.say(d.a, NEED)
    await eventually(async () => (await d.rows()).length === 2 && !(await d.held()).length, 'the mistyped name being taken')
    await d.deploy('right')
    await d.say(d.a, 'امسح المحادثة')
    await eventually(async () => (await d.log()).length >= 2, 'the right name being refused')
    refusedAs(await d.log(), 'other')
    assert.ok((await d.held()).length, 'the refused records are gone')
    console.log('LIMIT reader declaring no name: a mistyped source on the very first deployment is accepted and kept; the right name is then refused as "other"')
  })

  // The same slip, with the reader saying for itself which name it expects (TA-24).
  await deployment('typo', async (d) => {
    await d.join()
    await d.say(d.a, NEED)
    await d.say(d.a, 'أرسل لهم')
    await eventually(async () => (await d.log()).length >= 2 && (await d.held()).length === 2, 'two refused tries')
    refusedAs(await d.log(), 'misnamed')
    assert.deepEqual(await d.rows(), [], 'something was shown from a misnamed source')
    assert.equal(await d.stopped(), 'misnamed')
    await d.say(d.a, 'امسح المحادثة') // A change made while refused.
    const waiting = await d.held()
    assert.equal(waiting.length, 2)
    await d.deploy('right') // The correction, over the same storage, and no new message.
    await eventually(async () => !(await d.held()).length, 'the held records after mending the first name')
    await sleep(7000)
    assert.deepEqual(takenOnce(await d.log(), 'after mending the first name'), waiting)
    const after = await d.rows()
    assert.deepEqual(keys(after), waiting, 'a record was lost, added or listed twice')
    assert.equal(after.find((r) => r.key.startsWith('requests/')).status, 'cancelled', 'the change made while refused is missing')
    console.log('PASS reader declaring the name: a mistyped first binding is refused as "misnamed" and pins nothing; mended, the held records arrive once')
  }, named)

  // A wrong name pinned before the reader declared any, and the way out of it (TA-25).
  await deployment('typo', async (d) => {
    const wrong = LINES.typo.props.source
    await d.join()
    await d.say(d.a, NEED)
    await d.say(d.a, 'أرسل لهم')
    await eventually(async () => (await d.rows()).length === 2 && !(await d.held()).length, 'the mistyped name being taken')
    const first = await d.rows()

    // The line is put right and the reader now says whose records these should be: the two disagree with what is held.
    await d.deploy('right', named)
    await d.say(d.b, NEED)
    await eventually(async () => (await d.log()).length >= 2 && (await d.held()).length === 2, 'the right name being refused')
    refusedAs(await d.log(), 'pinned')
    assert.deepEqual(await d.rows(), first, 'a refused source changed what the console holds')
    assert.equal((await d.told('pinned', [wrong, 'ADMIN_'])).held, wrong)
    assert.deepEqual(await d.index(), nothing, 'the first index was called a separate one')
    const waiting = await d.held()
    console.log(`PASS a wrong name pinned before: the right one is refused as "pinned", the owner alone is told the held name, ${waiting.length} records held`)

    // The recovery as the guide writes it. No new message: what is held must come by itself.
    await d.deploy('right', separate)
    await eventually(async () => !(await d.held()).length, 'the held records arriving in the separate index')
    await sleep(7000)
    assert.deepEqual(takenOnce(await d.log(), 'into the separate index'), waiting)
    const second = await d.rows()
    assert.deepEqual(keys(second), waiting, 'the two indexes were mixed')
    const page = await d.page()
    assert.deepEqual([page.partial, page.total, page.stopped], [true, undefined, undefined])
    assert.deepEqual(await d.index(), onSeparate)
    console.log('PASS a separate index by the reader settings: the held records arrive once, none of the first index is in it, and it is read as a part')

    // Back: the first index as it was, and it still takes nothing from the corrected line.
    await d.deploy('right', named)
    assert.deepEqual(await d.rows(), first, 'the first index changed')
    assert.deepEqual(await d.index(), nothing, 'the notice outlived the way back')
    await d.say(d.b, 'أرسل لهم')
    await eventually(async () => (await d.log()).length >= 2 && (await d.held()).length >= 1, 'the change being refused again')
    refusedAs(await d.log(), 'pinned')
    assert.deepEqual(await d.rows(), first, 'the first index took a refused change')
    const later = await d.held()
    await d.deploy('right', separate)
    await eventually(async () => !(await d.held()).length, 'the change arriving after going forward again')
    await sleep(7000)
    assert.deepEqual(takenOnce(await d.log(), 'forward again'), later)
    const last = await d.rows()
    assert.deepEqual(keys(last), [...new Set([...keys(second), ...later])].sort(), 'a record was lost, added or listed twice')
    assert.deepEqual(await d.index(), onSeparate)
    console.log('PASS back to the first index and forward again: each as it was left, and a change made meanwhile arrives once')
  })

  // A separate index nothing has reached yet: the lists have nothing to show, and the owner is told which index it is.
  await deployment('right', async (d) => {
    assert.deepEqual([await d.rows(), await d.page()], [[], { error: 'not_connected' }])
    assert.deepEqual(await d.index(), onSeparate)
    console.log('PASS an empty separate index: the reader names it from its settings to the owner alone, and it goes with the setting')
    await d.deploy('right', named)
    assert.deepEqual(await d.index(), nothing)
  }, separate)

  // Records are read as ever while nothing can say from which index: the owner is told exactly that, with no name.
  await deployment('right', async (d) => {
    await d.say(d.a, NEED)
    await d.say(d.a, 'أرسل لهم')
    await eventually(async () => (await d.rows()).length === 2 && !(await d.held()).length, 'the records arriving')
    const read = await d.rows()
    assert.deepEqual(await d.index(), nothing)
    for (const [label, settings] of Object.entries(unsaid)) {
      await d.deploy('right', settings)
      assert.deepEqual(await d.index(), onUnverified, label)
      assert.deepEqual(await d.rows(), read, label + ': the records stopped being read')
    }
    await d.deploy('right', misset)
    assert.deepEqual(await d.index(), onUnverified, 'a setting out of form')
    await d.deploy('right', reader)
    assert.deepEqual([await d.index(), await d.rows()], [nothing, read], 'no recovery')
    console.log('PASS a reader that is older, slower than the console waits, or set out of form: the owner alone is told the source is unverified, and it goes when the reader answers again')
  })

  const judged = (binding, vars) => precheck([
    { where: 'temporary', config: { name: theirs.name, account_id: theirs.account_id, services: [binding] } },
    { where: 'temporary reader', config: { name: READER, vars } },
  ]).findings.filter((f) => f.level === 'reject').map((f) => f.code)
  assert.deepEqual([judged(LINES.unnamed), judged(LINES.typo)], [['missing'], []])
  assert.deepEqual([judged(LINES.right, expects), judged(LINES.typo, expects), judged(LINES.wrong, expects)], [[], ['misnamed'], ['misnamed']])
  console.log('PASS the pre-deployment check refuses the unnamed line; a mistyped name only when the reader declares the expected one')

  assert.equal((await digest(checkout)).digest('hex'), untouched, 'a file of the checkout was changed')
  console.log('PASS no file of their checkout was changed')
  const staging = existsSync(checkout + '/wrangler.tawallaha-stage.jsonc') ? await jsonc(checkout + '/wrangler.tawallaha-stage.jsonc') : {}
  const declared = [theirs, staging].filter((file) => file.services?.some((s) => s.binding === 'ADMIN_EVENTS')).length
  console.log(`NOT PRODUCTION READINESS: the binding above was in temporary copies; ${declared} of their settings files declare ADMIN_EVENTS`)
} finally {
  await rm(temp, { recursive: true, force: true })
}

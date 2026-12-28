// The console, its reader and the WhatsApp source as they would be in Tawallaha's staging account, against the
// TA-15 read contract and the TA-16 binding. It reads files and branches, changes and deploys nothing, and runs the
// Workers on this machine with invented data.
//
//   git fetch origin release/admin-web intelligence-engine
//   node src/portals/admin/server/test/staging-check.mjs [--tools <folder>]
//       [--console <ref:path | file>] [--reader <ref:path | file>]
//       [--source-ref <ref>] [--checkout <folder>] [--source <ref:path | file>] [--account <id>]
//
// By default: the console and reader files of origin/release/admin-web (the reader's event source settings if that
// branch has them), and `wrangler.tawallaha-stage.jsonc` with the code of origin/intelligence-engine.
//
// Exit 0: nothing is refused or missing, and intelligence-engine's own producer reached the console.
// Exit 2: the link is not complete yet. Exit 1: a setting is refused, or a check failed.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { explain, precheck } from './source-rules.mjs'
import { judge, parseJsonc, STAGING_ACCOUNT } from './staging-rules.mjs'
import { noNetwork, server, toolsIn } from './workerd-kit.mjs'

const { values: options } = parseArgs({
  options: Object.fromEntries(
    ['tools', 'console', 'reader', 'source', 'source-ref', 'checkout', 'account'].map((name) => [name, { type: 'string' }]),
  ),
})
const root = resolve(server, '../../../..')
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const has = (spec) => spawnSync('git', ['-C', root, 'cat-file', '-e', spec]).status === 0

const RELEASE = 'origin/release/admin-web'
const EVENTS_READER = 'src/portals/admin/wrangler.admin-read.events.jsonc'
const sourceRef = options['source-ref'] ?? 'origin/intelligence-engine'
const temp = await mkdtemp(join(tmpdir(), 'tawallaha-staging-'))
const checkout = options.checkout ? resolve(options.checkout) : temp

/** A settings file from disk or from a branch, and where it came from. */
async function settings(spec) {
  if (existsSync(spec)) return { file: parseJsonc(await readFile(spec, 'utf8')), from: resolve(spec) }
  if (!spec.includes(':')) throw new Error('no such file: ' + spec)
  const ref = spec.split(':')[0]
  return { file: parseJsonc(git('show', spec)), from: `${spec} (${git('rev-parse', '--short', ref).trim()})`, ref }
}

let status = 1
try {
  if (!options.checkout) {
    const archive = join(temp, 'source.tar')
    git('archive', '-o', archive, sourceRef, 'server', 'shared/contracts/partner', 'wrangler.tawallaha.jsonc', 'wrangler.tawallaha-stage.jsonc')
    execFileSync('tar', ['-x', '-f', archive, '-C', temp])
  }
  const readers = [`${RELEASE}:${EVENTS_READER}`, `${RELEASE}:src/portals/admin/wrangler.admin-read.jsonc`]
  const read = {
    console: await settings(options.console ?? `${RELEASE}:wrangler.admin.routes.jsonc`),
    reader: await settings(options.reader ?? (has(readers[0]) ? readers[0] : readers[1])),
    source: await settings(options.source ?? (options.checkout
      ? join(checkout, 'wrangler.tawallaha-stage.jsonc') : `${sourceRef}:wrangler.tawallaha-stage.jsonc`)),
  }
  console.log('SETTINGS')
  for (const [where, { from }] of Object.entries(read)) console.log(`  ${where}: ${from}`)

  const findings = judge(Object.fromEntries(Object.entries(read).map(([where, { file }]) => [where, file])), {
    account: options.account ?? STAGING_ACCOUNT,
  })
  // The staging source and the production one must not share a name on the events door (source-precheck.mjs).
  const production = options.checkout ? join(checkout, 'wrangler.tawallaha.jsonc') : `${sourceRef}:wrangler.tawallaha.jsonc`
  const named = [read.source, await settings(production)].map(({ file, from }) => ({ where: from, config: file }))
  for (const finding of precheck(named).findings.filter((f) => f.code === 'duplicate'))
    findings.push({ level: 'reject', where: 'source', what: explain(finding) })
  // The files may be right and the code behind them older than the contract they are judged by.
  if (read.console.ref) {
    const behind = git('diff', '--name-only', read.console.ref, 'HEAD', '--', 'shared/contracts/admin',
      'src/portals/admin/server', 'src/portals/admin/src', ':(exclude)src/portals/admin/server/test').split('\n').filter(Boolean)
    if (behind.length)
      findings.push({
        level: 'missing', where: 'console',
        what: `the code on ${read.console.ref} differs from the code checked here in ${behind.length} files` +
          (behind.some((f) => f.startsWith('shared/contracts/')) ? ', the contract among them' : ''),
      })
  } else console.log('  (the console file is not from a branch, so its code was not compared)')

  /** Does the source, with the settings it has, take a WhatsApp message at all? */
  async function probe(source) {
    const { bundle, Miniflare } = toolsIn(options.tools)
    const main = './' + source.main
    // What the deployment names: the handler and the classes its bindings ask for.
    const classes = (source.durable_objects?.bindings ?? []).map((b) => b.class_name)
    const script = await bundle({
      stdin: { resolveDir: checkout, contents: `export {${['default', ...classes].join()}} from '${main}'` },
    })
    const secret = 'fixture-sign'
    const sender = '966511111111'
    const bindings = {
      WABA_ID: '11', PHONE_ID: '22', ...source.vars, META_APP_SECRET: secret, WA_VERIFY_TOKEN: 'fixture-verify',
      WA_ACCESS_TOKEN: 'fixture-wa', OPENAI_API_KEY: 'fixture-openai', OPENAI_MODEL: 'test', GRAPH_VERSION: 'v24.0', PILOT_SENDERS: sender,
    }
    let answered = 0
    const mf = new Miniflare({
      modules: true, script, compatibilityDate: source.compatibility_date,
      compatibilityFlags: source.compatibility_flags ?? [],
      durableObjects: Object.fromEntries((source.durable_objects?.bindings ?? []).map((b) => [b.name, { className: b.class_name, useSQLite: true }])),
      bindings,
      // Whatever it is bound to answers: only whether the message is taken is asked here.
      serviceBindings: Object.fromEntries((source.services ?? []).map((s) => [s.binding, () => Response.json({ results: [] })])),
      outboundService: async (request) => {
        const { host } = new URL(request.url)
        if (host === 'graph.facebook.com') return Response.json({ messages: [{ id: 'wamid.' + ++answered }] })
        return host === 'api.openai.com' ? Response.json({ status: 'completed', output: [] }) : noNetwork()
      },
    })
    try {
      const message = { from: sender, id: 'in.1', type: 'text', timestamp: String(Math.floor(Date.now() / 1000)), text: { body: 'مرحبا' } }
      const body = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{ id: bindings.WABA_ID, changes: [{ field: 'messages', value: { metadata: { phone_number_id: bindings.PHONE_ID }, messages: [message] } }] }],
      })
      const reply = await mf.dispatchFetch('https://staging.example/webhook', {
        method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') },
      })
      if (reply.status !== 200) return `answers a signed message with ${reply.status}`
      for (let i = 0; i < 100 && !answered; i++) await new Promise((r) => setTimeout(r, 50))
      return answered ? undefined : 'takes a signed message and does nothing with it'
    } finally {
      await mf.dispose()
    }
  }
  const idle = await probe(read.source.file)
  if (idle) findings.push({ level: 'missing', where: 'source', what: `${read.source.file.main} ${idle}: no event can come from it` })

  for (const level of ['reject', 'missing'])
    for (const finding of findings.filter((f) => f.level === level)) console.log(`  ${level.toUpperCase()} ${finding.where}: ${finding.what}`)

  /** The event's way to the console, run by source.workerd.mjs with the event source's own reader. */
  function events(standIn) {
    const run = spawnSync(process.execPath, [
      server + 'test/source.workerd.mjs', checkout, '--reader', server + '../wrangler.admin-read.events.jsonc',
      ...(options.tools ? ['--tools', resolve(options.tools)] : []), ...(standIn ? ['--stand-in'] : []),
    ], { encoding: 'utf8', timeout: 5 * 60_000 })
    for (const line of run.stdout.split('\n')) if (/^(PASS|BLOCKED) /.test(line)) console.log('  ' + line)
    const result = /^RESULT producer=(\w+) stand-in=(\w+)$/m.exec(run.stdout)
    if ((run.status === 0 || run.status === 2) && result) return { producer: result[1], clean: run.status === 0 }
    console.log('  FAIL ' + (/^\s*(?:\w*Error|AssertionError)\b.*$/m.exec(run.stderr)?.[0].trim() ?? 'the run did not finish'))
    return { producer: 'failed', clean: false }
  }
  console.log(`PRODUCER (intelligence-engine's own), ${options.checkout ? checkout : `${sourceRef} (${git('rev-parse', '--short', sourceRef).trim()})`}`)
  const own = events(false)
  // A producer that passes over the test's own binding has not passed as deployed; the word alone would say it had.
  console.log('  result:', own.producer === 'passed' && !own.clean
    ? 'PASSED AS A TEST ONLY, NOT READY: see the BLOCKED line'
    : { passed: 'PASSED', not_built: 'NOT BUILT', failed: 'FAILED' }[own.producer])
  if (own.producer === 'passed') console.log('  note: it also needs the secret ADMIN_ID_KEY on the WhatsApp Worker; no file shows whether it is set')

  console.log('STAND-IN (this repository\'s; says nothing about the producer above)')
  let standIn = 'not run'
  if (own.producer === 'not_built') standIn = events(true).producer === 'failed' ? 'FAILED' : 'PASSED'
  console.log('  result:', standIn)

  const refused = findings.filter((f) => f.level === 'reject').length
  const absent = findings.length - refused
  status = refused || own.producer === 'failed' || standIn === 'FAILED' ? 1 : absent || !own.clean ? 2 : 0
  console.log(`VERDICT: ${refused} refused, ${absent} missing — ` +
    ['ready: the producer reached the console', 'refused or failed', 'not complete'][status])
} finally {
  await rm(temp, { recursive: true, force: true })
}
process.exitCode = status

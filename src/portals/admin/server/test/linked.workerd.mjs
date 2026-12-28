// A request, its offer and the partner behind it through the console's private binding, on this machine only. The
// binding is the one bind-source.mjs writes into the console's own deploy settings, read back by the tool that would
// deploy them (dry run); what answers it is the test source beside this file, with invented records.
// Build the console into dist/admin-site first (ops/admin/README.md).
//   node src/portals/admin/server/test/linked.workerd.mjs [tools folder]
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { consoleWithRoles, noNetwork, ownerSetup, server, signedIn, toolsIn } from './workerd-kit.mjs'
import { upload, wranglerIn } from './wrangler-kit.mjs'

const tools = toolsIn(process.argv[2])
const wrangler = wranglerIn(process.argv[2])
const root = server + '../../../../'
assert.ok(existsSync(root + 'dist/admin-site'), 'build the console first: see ops/admin/README.md')
const sourceScript = await tools.bundle({ entryPoints: [server + 'test/test-source.worker.mjs'] })
const roleScript = await consoleWithRoles(tools)
// The same values as SETS in the test source, which only loads inside workerd.
const A = { request: 'rq_' + 'aaaa'.repeat(6), partner: 'pt_' + 'aaaa'.repeat(6), company: 'شركة الاختبار الأولى', person: 'PRIVATE-PERSON-A', price: 350 }
const B = { request: 'rq_' + 'bbbb'.repeat(6), partner: 'pt_' + 'bbbb'.repeat(6), company: 'شركة الاختبار الثانية', person: 'PRIVATE-PERSON-B', price: 975 }
const PEOPLE = [A.person, B.person]

const folder = await mkdtemp(join(tmpdir(), 'linked-'))
/** The console as the generated settings bind it. */
async function bound(serves) {
  const file = join(await mkdtemp(join(folder, 'config-')), 'bound.jsonc')
  const written = spawnSync(process.execPath, [server + 'bind-source.mjs', '--service', 'test-source', '--serves', serves, '--out', file], { encoding: 'utf8' })
  assert.equal(written.status, 0, written.stdout + written.stderr)
  const { worker } = await upload(wrangler, file, dirname(file))
  assert.deepEqual(worker.serviceBindings, { ADMIN_SOURCE: { name: 'test-source', entrypoint: 'AdminRead' } })
  assert.deepEqual(worker.bindings, { ADMIN_SOURCE_SERVES: serves })
  return worker
}

async function scenario(name, serves, { script } = {}, run) {
  const worker = await bound(serves)
  const { owner, bindings } = ownerSetup()
  const mf = new tools.Miniflare({
    workers: [
      {
        ...worker, ...(script && { script }), name: 'admin',
        serviceBindings: { ...worker.serviceBindings, ASSETS: () => new Response('console') },
        bindings: { ...worker.bindings, ...bindings },
      },
      { name: 'test-source', modules: true, script: sourceScript, compatibilityDate: '2025-12-01', outboundService: noNetwork },
    ],
  })
  const swap = async (gen) => assert.equal((await (await mf.getWorker('test-source')).fetch('https://source/?gen=' + gen)).status, 204)
  const as = async (role) => assert.equal((await mf.dispatchFetch('https://tawallaha.com/api/admin/__role?role=' + role)).status, 204)
  try {
    await swap('a')
    await run({ ...(await signedIn(mf, owner, PEOPLE)), swap, as })
    console.log('PASS', name)
  } finally {
    await mf.dispose()
  }
}

/** One request with its offers, and the company of the first of them among the partners under the same id. */
async function linked(api, set) {
  const list = await api('list/requests', {})
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.rows.map((row) => [row.id, row.offersCount]), [[set.request, 2]])
  const { status, body } = await api('requests/' + set.request)
  assert.equal(status, 200)
  assert.equal(body.detail, undefined)
  assert.deepEqual(body.offers.map((o) => [o.price, o.partnerName, o.partnerKind]),
    [[set.price, set.company, 'company'], [set.price + 50, undefined, 'individual']])
  assert.equal(body.contacts[0].partnerId, set.partner)
  const partners = (await api('list/partners', {})).body
  assert.deepEqual(partners.rows.map((row) => [row.id, row.name]), [[set.partner, set.company]])
}

const ALL = 'requests,users,partners,requestDetail'
try {
  await scenario('the deployable code, bound as written: a request, its offer and the partner, then a replaced source', ALL, {}, async ({ api, swap }) => {
    await linked(api, A)
    await swap('b')
    await linked(api, B)
    // Nothing of the first source is held: not its request, and not a word of it in what is answered now.
    assert.equal((await api('requests/' + A.request)).status, 404)
    const now = JSON.stringify([(await api('list/requests', {})).body, (await api('list/partners', {})).body, (await api('requests/' + B.request)).body])
    for (const old of [A.request, A.partner, A.company, String(A.price)]) assert.ok(!now.includes(old), 'still answered: ' + old)
    await swap('down')
    for (const [path, body] of [['list/requests', {}], ['list/partners', {}], ['requests/' + B.request]])
      assert.deepEqual(await api(path, body), { status: 503, body: { error: 'unavailable' } }, path)
  })

  // [may read requests, may read partners]
  const ROLES = {
    owner: [true, true], general_manager: [true, true], ops_manager: [true, true], ops_agent: [true, true], partner_manager: [true, true],
    quality: [true, true], viewer: [true, true], support: [true, false], finance: [false, false],
  }
  await scenario('each role gets of the request, the offer and the partner only what it may', ALL, { script: roleScript }, async ({ api, as }) => {
    for (const [role, [requests, partners]] of Object.entries(ROLES)) {
      await as(role)
      const list = await api('list/partners', {})
      assert.equal(list.status, partners ? 200 : 403, role + ' partners')
      const detail = await api('requests/' + A.request)
      assert.equal(detail.status, requests ? 200 : 403, role + ' request')
      if (!requests) {
        assert.ok(!JSON.stringify(detail.body).includes(String(A.price)), role)
        continue
      }
      assert.deepEqual(detail.body.offers.map((o) => o.price), [A.price, A.price + 50], role)
      const told = JSON.stringify(detail.body)
      assert.equal(told.includes(A.company), partners, role + ' company name')
      assert.equal(told.includes(A.partner), partners, role + ' partner id')
      // Only the owner is told anything about the index.
      assert.deepEqual((await api('index')).body, {}, role)
    }
  })

  await scenario('without requestDetail named, the request and the partner show and the offers are said to be unconnected', 'requests,users,partners', {}, async ({ api }) => {
    const { body } = await api('requests/' + A.request)
    assert.deepEqual([body.detail, body.offers, body.offersCount], ['not_connected', undefined, 2])
    assert.equal((await api('list/partners', {})).body.rows.length, 1)
  })
} finally {
  await rm(folder, { recursive: true, force: true })
}

/**
 * TA-16: the portal says why there is nothing to show: receiving is not on, the switchboard cannot
 * be reached, or there really are no requests. The switchboard is a stand-in.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dashboard, listResult } from '../../shared/contracts/partner'
import { phoneStandIn } from './phone-standin.testing'
import { switchboardSource } from './switchboard'
import { switchboardStandIn } from './switchboard-standin.testing'
import { browser, fakeServer, ORIGIN, PHONE_A, type FakeServer } from './testing'

const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'

function setup({ connected = true } = {}) {
  const board = switchboardStandIn()
  const server = fakeServer(
    ORIGIN,
    connected ? { switchboard: switchboardSource(board, { timeoutMs: 500 }) } : {},
  )
  return { board, server }
}

async function emailPartner(server: FakeServer) {
  const tab = browser(server)
  const email = 'new@demo.example'
  const started = await tab.post('/auth/email/start', { email })
  const { challengeId } = started.body
  await tab.post('/auth/email/verify', { challengeId, code: server.mailer.sent.at(-1)!.code })
  await tab.post(
    '/auth/email/register',
    { type: 'company', name: 'ورشة', city: 'الرياض', service: 'طباعة', consent: true, challengeId },
    { key: 'k' },
  )
  await tab.whoAmI()
  return { tab, partnerId: server.partners.partners.get(email)!.id }
}

test('not connected: list and figures say receiving is off, and nobody is asked', async () => {
  const { board, server } = setup({ connected: false })
  const { tab } = await emailPartner(server)
  assert.equal(listResult.parse((await tab.get(LIST)).body).intake, 'off')
  assert.equal(dashboard.parse((await tab.get('/dashboard')).body).intake, 'off')
  assert.deepEqual(board.asked, [])
})

test('connected and empty is just empty; a partner not yet activated is told apart', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const empty = listResult.parse((await tab.get(LIST)).body)
  assert.deepEqual([empty.total, empty.intake], [0, undefined])
  assert.equal((await tab.get('/dashboard')).body.intake, undefined)

  board.link(partnerId)
  board.inactive = true
  const off = listResult.parse((await tab.get(LIST)).body)
  assert.deepEqual([off.total, off.intake], [0, 'inactive'])
  assert.equal((await tab.get('/dashboard')).body.intake, 'inactive')

  board.inactive = false
  assert.equal(listResult.parse((await tab.get(LIST)).body).total, 1)
})

test('a switchboard that cannot be reached is named, never shown as empty', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const failures = [
    () => (board.down = true),
    () => ((board.down = false), (board.leak = { phone: '966551234567' })),
  ]
  for (const fail of failures) {
    fail()
    for (const path of [LIST, '/dashboard', `/requests/${id}`]) {
      const res = await tab.get(path)
      assert.deepEqual([res.status, res.body], [503, { error: 'switchboard_unavailable' }], path)
    }
  }
  board.leak = null
  assert.equal((await tab.get(LIST)).body.total, 1)
})

test('a WhatsApp partner never hears about the switchboard', async () => {
  const { board, server } = setup()
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(PHONE_A))!.split(';')[0]
  await tab.whoAmI()
  assert.equal((await tab.get(LIST)).body.intake, undefined)
  server.registry.down = true
  assert.deepEqual((await tab.get(LIST)).body, { error: 'unavailable' })
  assert.deepEqual(board.asked, [])
})

test('the return from WhatsApp goes to the portal, whatever the link also says', async () => {
  const wa = phoneStandIn()
  const server = fakeServer(ORIGIN, { phone: { proofs: wa, home: '/partners/portal/' } })
  const tab = browser(server)
  const started = await tab.post('/phone/start', { phone: PHONE_A })
  const state = (started.body.link as string).slice(-64)
  const extra =
    '&next=https://evil.example&redirect=//evil.example&home=https://evil.example#https://evil.example'
  const proof = wa.prove(state, PHONE_A)
  for (const headers of [{ Cookie: tab.flow }, {}]) {
    const res = await server.api.handle(
      new Request(`${ORIGIN}/partner/v1/phone/return?proof=${proof}${extra}`, {
        headers: headers as Record<string, string>,
      }),
    )
    assert.match(res.headers.get('Location')!, /^\/partners\/portal\/(#\/login\?phone=[a-z_]+)?$/)
  }
})

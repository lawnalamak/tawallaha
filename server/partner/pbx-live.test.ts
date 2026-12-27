/**
 * TA-14: the portal server against the real switchboard (lawnalamak/tawallaha-pbx), in one
 * process. Its own host, database, staff logins and admin routes are used; partners are email-only
 * and no WhatsApp invitation exists anywhere. Nothing is dialled or sent.
 *
 * The switchboard is another repository. Point PARTNER_PBX_DIR at a checkout of its
 * feature/cloud-pbx branch with `npm ci` done in backend/. Without it the suite is skipped, not
 * passed.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import type { PartnerRequest } from '../../shared/contracts/partner'
import { switchboardSource } from './switchboard'
import { browser, fakeServer, ORIGIN, type FakeServer } from './testing'

const HOUR = 3_600_000
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'
const HARNESS = 'backend/test/outbound-harness.js'
const dir = process.env.PARTNER_PBX_DIR ?? ''
const skip =
  dir && existsSync(join(dir, HARNESS))
    ? false
    : 'needs PARTNER_PBX_DIR: a checkout of tawallaha-pbx (feature/cloud-pbx) with backend/node_modules'

type Tab = ReturnType<typeof browser>

async function world(t: TestContext) {
  const { directory } = await import(pathToFileURL(join(dir, HARNESS)).href)
  const d = await directory(t, { partners: false })
  // Their clock is fixed in the past; the portal runs on the real one.
  d.f.advance(Math.floor(Date.now() / 1000) - d.seconds())

  const asked: { route: string; body: any }[] = []
  const server = fakeServer(ORIGIN, {
    switchboard: switchboardSource({
      fetch(url, init) {
        asked.push({ route: new URL(url).pathname, body: JSON.parse(init.body as string) })
        return d.pbx.switchboard.fetch(url, init)
      },
    }),
  })

  /** Registers by email alone, then the owner records the partner and its consent by that id. */
  async function partner(email: string, label: string, { agreed = true } = {}) {
    const tab = browser(server)
    const started = await tab.post('/auth/email/start', { email })
    const code = server.mailer.sent.filter((m) => m.to === email).at(-1)!.code
    const { challengeId } = started.body
    await tab.post('/auth/email/verify', { challengeId, code })
    const made = await tab.post(
      '/auth/email/register',
      { type: 'company', name: label, city: 'الرياض', service: 'طباعة', consent: true, challengeId },
      { key: 'register-' + email },
    )
    assert.equal(made.status, 200, JSON.stringify(made.body))
    await tab.whoAmI()
    const partnerId = server.partners.partners.get(email)!.id
    await d.admin('/api/admin/partners', { body: { partnerId, label, verifiedBy: 'email' } })
    if (agreed) await d.consent(partnerId, 'requests')
    return { tab, partnerId }
  }
  return { d, server, asked, partner }
}

const offer = (server: FakeServer, price = 200, type = 'send_offer') => ({
  type,
  offer: {
    form: 'quick',
    kind: 'total',
    price,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(server.now() + 24 * HOUR).toISOString(),
    durationMinutes: 60,
    terms: '',
    warranty: '',
    validUntil: new Date(server.now() + 24 * HOUR).toISOString(),
    note: '',
    attachments: [],
  },
})
const send = (tab: Tab, id: string, command: object, key: string) =>
  tab.post(`/requests/${id}/commands`, command, { key })
const items = async (tab: Tab) => {
  const res = await tab.get(LIST)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body.items as PartnerRequest[]
}

describe('TA-14: the portal on the real switchboard', { skip }, () => {
  test('an email partner sees only what was linked to its id, with no invitation anywhere', async (t) => {
    const w = await world(t)
    const a = await w.partner('a@demo.example', 'مطبعة أ')
    const b = await w.partner('b@demo.example', 'مطبعة ب')
    const mine = await w.d.request('طباعة مئتي بطاقة قبل الخميس')
    await w.d.link(mine, a.partnerId)

    const [view] = await items(a.tab)
    assert.deepEqual([view.id, view.state, view.contact, view.exactLocation], [mine, 'new', null, null])
    assert.match(view.reference, /^TW-/)
    assert.deepEqual(await items(b.tab), [])
    assert.equal((await b.tab.get(`/requests/${mine}`)).status, 404)
    assert.equal((await send(b.tab, mine, offer(w.server), 'k')).status, 404)

    // The switchboard is told the partner's id and nothing else about it.
    for (const { body } of w.asked) assert.deepEqual(Object.keys(body.partner), ['partnerId'])
    // The WhatsApp record was never written.
    assert.equal(w.server.registry.applyCalls, 0)
  })

  test('two linked partners each answer once and never see the other’s offer', async (t) => {
    const w = await world(t)
    const a = await w.partner('a@demo.example', 'مطبعة أ')
    const b = await w.partner('b@demo.example', 'مطبعة ب')
    const id = await w.d.request('لوحة محل')
    await w.d.link(id, a.partnerId)
    await w.d.link(id, b.partnerId)

    const first = offer(w.server, 211)
    assert.equal((await send(a.tab, id, first, 'k')).status, 200)
    assert.equal((await send(a.tab, id, first, 'k')).status, 200)
    assert.equal((await send(a.tab, id, offer(w.server, 150), 'k2')).status, 409)
    assert.equal((await send(b.tab, id, offer(w.server, 187), 'k')).status, 200)
    const seen = await items(a.tab)
    assert.deepEqual(
      seen.map((r) => r.offers.map((o) => o.price)),
      [[211]],
    )
    assert.ok(!JSON.stringify(seen).includes('187'))
  })

  test('discount, revision, withdrawal and cancellation go through their rules', async (t) => {
    const w = await world(t)
    const a = await w.partner('a@demo.example', 'مطبعة أ')
    const id = await w.d.request('ختم شركة')
    await w.d.link(id, a.partnerId)
    assert.equal((await send(a.tab, id, offer(w.server, 200), 'k1')).status, 200)

    await w.d.admin(`/api/admin/requests/${id}/discount`, { body: { partnerId: a.partnerId } })
    assert.equal((await items(a.tab))[0].state, 'negotiating')
    const revised = await send(a.tab, id, offer(w.server, 170, 'revise_offer'), 'k2')
    assert.deepEqual([revised.status, revised.body.offers[0].price], [200, 170])

    const gone = await send(a.tab, id, { type: 'withdraw_offer', reason: 'تعارض' }, 'k3')
    assert.deepEqual([gone.status, gone.body.state], [200, 'open'])
    assert.equal((await send(a.tab, id, { type: 'withdraw_offer', reason: 'تعارض' }, 'k3')).status, 200)
    assert.equal((await send(a.tab, id, offer(w.server, 180), 'k4')).status, 200)

    await w.d.admin(`/api/admin/requests/${id}/cancel`, { body: {} })
    assert.equal((await items(a.tab))[0].state, 'cancelled')
    assert.equal((await send(a.tab, id, offer(w.server, 160, 'revise_offer'), 'k5')).status, 409)
  })

  test('a partner who did not agree, or withdrew agreement, is served nothing', async (t) => {
    const w = await world(t)
    const quiet = await w.partner('quiet@demo.example', 'ورشة', { agreed: false })
    const a = await w.partner('a@demo.example', 'مطبعة أ')
    const id = await w.d.request('تصوير مخططات')
    await w.d.admin(`/api/admin/requests/${id}/links`, {
      body: { partnerId: quiet.partnerId },
      status: 409,
    })
    await w.d.link(id, a.partnerId)
    assert.equal((await items(a.tab)).length, 1)
    await w.d.admin(`/api/admin/partners/${a.partnerId}/consents/requests/revoke`, { body: {} })
    assert.deepEqual(await items(a.tab), [])
    assert.deepEqual(await items(quiet.tab), [])
    assert.equal((await send(a.tab, id, offer(w.server), 'k')).status, 404)
  })
})

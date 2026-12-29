import { test } from 'node:test'
import assert from 'node:assert/strict'
import { operations } from '../operations.js'
import { harness } from './harness.js'

const at = Date.now()
const binding = { async fetch(request: Request) {
  switch (new URL(request.url).pathname) {
    case '/admin-activity': return Response.json({ asOf: at, rows: [{
      user: { id: 'us_aaaa', account: 'private-account' }, queued: 1,
      requests: [{ id: 'rq_aaaa', userId: 'us_aaaa', status: 'paused', title: 'private-title',
        extras: { offers: [{ price: 123, currency: 'SAR', noteExtra: 'private-offer' }] } }],
    }], reports: [{ kind: 'rating', at, stars: 4, text: 'private-report' }] })
    case '/admin-partners': return Response.json({ asOf: at, rows: [
      { id: 'pt_aaaa', kind: 'individual', name: 'private-name', available: true },
    ] })
    case '/admin-channel': return Response.json({ asOf: at, rows: [{ user: { id: 'wa_aaaa' }, delivered: 2, failed: 1 }], sender: 'payment' })
    case '/api/personal/health': return Response.json({ ok: true, email: true, ai: true })
    default: throw Error('unexpected destination')
  }
} }

test('reports require the matching permission, strip identity fields and distinguish delivery failures', async () => {
  const h = await harness({ ...operations(binding, binding), basis: 'actual' })
  assert.equal((await h.client().get('/live/home')).status, 401)
  await h.addStaff('boss', 'owner')
  await h.addStaff('agent', 'ops_agent')
  const owner = await h.signIn('boss')
  const agent = await h.signIn('agent')
  for (const section of ['support','finance','ai','system'])
    assert.equal((await agent.get('/live/' + section)).status, 403)
  for (const section of ['home','support','finance','ai','system','comms']) {
    const res = await owner.get('/live/' + section)
    assert.equal(res.status, 200)
    assert.doesNotMatch(JSON.stringify(res.body), /private-/)
  }
  const home = (await owner.get('/live/home')).body
  assert.equal(home.stats.people, 2)
  assert.equal(home.stats.requests, 1)
  assert.equal(home.stats.failed, 1)
  assert.equal(home.stats.sender, 'payment')
  assert.equal(home.stats.available, 1)
  for (const resource of ['users', 'requests', 'partners']) {
    const res = await owner.post('/list/' + resource, {})
    assert.equal(res.status, 200)
    assert.doesNotMatch(JSON.stringify(res.body), /private-/)
  }
  const request = await owner.get('/requests/rq_aaaa')
  assert.equal(request.body.status, 'paused')
  assert.equal(request.body.offers[0].price, 123)
  assert.doesNotMatch(JSON.stringify(request.body), /private-/)
})

test('a lost channel does not erase other sources or report zero deliveries', async () => {
  const down = { fetch: async () => new Response(null, { status: 503 }) }
  const h = await harness(operations(down, binding))
  await h.addStaff('boss', 'owner')
  const owner = await h.signIn('boss')
  const home = (await owner.get('/live/home')).body
  assert.equal(home.sources.channel, false)
  assert.equal(home.stats.delivered, undefined)
  assert.equal(home.stats.partners, undefined)
  assert.equal((await owner.post('/list/partners', {})).status, 503)
  assert.equal((await owner.post('/list/requests', {})).body.rows.length, 1)
})

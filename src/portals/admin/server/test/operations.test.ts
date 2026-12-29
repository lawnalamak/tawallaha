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

test('verification records use exact private matches, never just phone suffixes', async () => {
  const id = 'pt_' + 'a'.repeat(20)
  let reveals = 0
  const match = 'b'.repeat(64)
  const linked = { async fetch(request: Request) {
    if (request.url.endsWith('/admin-proof')) {
      assert.equal(request.headers.get('x-tw-contact'), id)
      return Response.json({lastVerifiedAt:at})
    }
    if (request.headers.has('x-tw-contact')) {
      assert.equal(request.url,'https://tawallaha.internal/admin-partners')
      assert.equal(request.headers.get('x-tw-contact'),id)
      reveals++
      return Response.json({ phone: '+966500001234', name: 'private-client', ignored: 'secret' })
    }
    if (request.url.endsWith('/admin-partners')) return Response.json({ asOf: at, rows: [
      { id, kind:'individual', city:'jubail', phone:'•••• 1234', match },
    ] })
    if (request.url.endsWith('/admin-channel')) return Response.json({ asOf: at, rows: [
      {user:{id:'wa_aaaa',phone:'•••• 1234',requestCity:'الدمام',status:'active'}},
    ], codes: [
      { at, match, suffix:'1234', status:'read', deliveredAt:at, verifiedAt:at, code:'private-code' },
      { at, match:'c'.repeat(64), suffix:'1234', status:'failed' },
      { at, suffix:'2222', status:'accepted' },
    ] })
    return binding.fetch(request)
  } }
  const h = await harness({ ...operations(linked, binding), basis: 'actual' })
  await h.addStaff('boss','owner')
  await h.addStaff('agent','ops_agent')
  const owner = await h.signIn('boss')
  const agent = await h.signIn('agent')
  const list = await owner.post('/list/partners', {})
  assert.deepEqual(list.body.choices.city,['الجبيل'])
  assert.equal(list.body.rows[0].phone,'•••• 1234')
  assert.equal(list.body.rows[0].lastPhoneVerification,undefined)
  const detailList = await owner.post('/list/partners',{filters:{id}})
  assert.equal(detailList.body.rows[0].lastPhoneVerification,at)
  const users = await owner.post('/list/users',{filters:{requestCity:'الدمام'}})
  assert.equal(users.body.rows[0].requestCity,'الدمام')
  const comms = (await owner.get('/live/comms')).body
  assert.equal(comms.stats.deliveredCodes,1)
  assert.equal(comms.stats.verifiedCodes,1)
  assert.equal(comms.stats.failedCodes,1)
  assert.equal(comms.stats.pendingCodes,1)
  assert.equal(comms.codes[0].partnerId,id)
  assert.equal(comms.codes[1].partnerId,undefined)
  assert.equal((await owner.get('/live/home')).body.codes,undefined)
  assert.doesNotMatch(JSON.stringify([list.body,comms]), /bbbbbbbbbb|private-|96650000/)
  const path = '/users/'+id+'/reveal'
  const reason = 'مراجعة طلب الشريك'
  assert.equal((await agent.post(path,{reason})).status,403)
  assert.equal((await owner.post(path,{reason:'x'})).status,400)
  assert.equal(reveals,0)
  const detail = await owner.post(path,{reason})
  assert.equal(detail.status,200)
  assert.equal(detail.headers.get('cache-control'),'no-store')
  assert.deepEqual(detail.body,{phone:'+966500001234',name:'private-client'})
  assert.equal(reveals,1)
  assert.match(await h.dump(),/pii.reveal.request/)
  assert.doesNotMatch(await h.dump(), /private-client|966500001234/)
})

test('prior verification remains distinct from new deliveries and is not sent without partner permission', async () => {
  const id = 'pt_'+'a'.repeat(20)
  const start = Date.parse('2026-12-29T06:56:25.733Z')
  const previous = start - 120000
  const savedNow = Date.now
  const legacy = { async fetch(req: Request) {
    if (req.url.endsWith('/admin-proof')) return Response.json({ lastVerifiedAt: previous })
    if (req.url.endsWith('/admin-partners')) return Response.json({ asOf: at, rows:[{id,phone:'•••• 1234',city:'الجبيل'}] })
    if (req.url.endsWith('/admin-channel')) return Response.json({ asOf: at, rows:[],codes:[] })
    throw Error('unexpected request')
  } }
  try {
    Date.now = () => start + 3000
    const { live } = operations(legacy,legacy)
    const report = await live!('comms',['partners.view','comms.view'])
    assert.equal(report.priorProofs?.[0]?.at, previous)
    assert.equal(report.stats.lastVerification, previous)
    assert.equal(report.stats.verifiedCodes, 1)
    assert.equal(report.stats.deliveredCodes, 0)
    assert.equal(report.stats.codeAttempts, 0)
    assert.equal((await live!('comms',['comms.view'])).priorProofs, undefined)
    Date.now = () => start + 86400000
    assert.equal((await live!('comms',['partners.view','comms.view'])).priorProofs?.length,0)
  } finally { Date.now = savedNow }
})

test('PBX validates partner, request and version, keeps signal data out of storage', async () => {
  const partner = 'pt_'+'a'.repeat(20)
  const src = operations(binding,binding)
  const h = await harness({ ...src, basis:'actual',
    sources:{...src.sources, partners:async () => ({asOf:at,since:0,rows:[{ id:partner, phone:'•••• 2345',city:'الجبيل' }]})},
    voice:async (_,body) => body.action === 'presence' ? {state:'online',ready:[partner]} : {state:'ring',id:'voice-id'},
  })
  await h.addStaff('boss','owner')
  await h.addStaff('agent','ops_agent')
  const owner = await h.signIn('boss')
  const input = {action:'create', partner, due:h.clock.now+3600000, request:'rq_aaaa'}
  assert.equal((await h.client().get('/pbx')).status,401)
  assert.equal((await owner.post('/pbx',{...input,partner:'private-name'})).status,400)
  assert.equal((await owner.post('/pbx',{...input,request:'rq_abcd'})).status,404)
  const { status, body } = await owner.post('/pbx',input)
  assert.equal(status,200)
  assert.equal((await owner.post('/pbx',input)).status,409)
  const first = (await owner.get('/pbx')).body
  assert.equal(first.items.length,1)
  assert.equal(first.voice.ready[0],partner)
  const update = (action:string,revision:number) => owner.post('/pbx',{id:body.id, action,revision})
  assert.equal((await update('claim',1)).status,200)
  assert.equal((await update('done',1)).status,409)
  assert.equal((await update('done',2)).status,200)
  assert.equal((await update('cancelled',3)).status,409)
  assert.equal((await owner.post('/pbx',{action:'dial',partner,sdp:'private-sdp'})).status,200)
  assert.equal((await owner.get('/pbx')).body.calls.length,1)
  assert.doesNotMatch(await h.dump(),/private-sdp|private-title|2345••/)
})

test('persistent directory deduplicates active rows and respects last verification without claiming delivery',async () => {
  const personal = {fetch:async () => Response.json({asOf:at, directory:[
    {id:'us_aaaa',city:'الخبر'},{id:'us_bbbb',city:'الجبيل',lastActiveAt:at-90000000},
  ], rows:[{user:{id:'us_aaaa',city:'الرياض',lastActiveAt:at},requests:[],queued:0}]})}
  const portal = {fetch:async (r:Request) => r.url.endsWith('admin-channel')
    ? Response.json({asOf:at,rows:[],codes:[{suffix:'0000',status:'accepted',at,verifiedAt:at}]})
    : binding.fetch(r)}
  const h = await harness({...operations(portal, personal),basis:'actual'})
  await h.addStaff('boss','owner')
  const user = await h.signIn('boss')
  const users = (await user.post('/list/users',{})).body
  assert.equal(users.rows.length,2)
  assert.equal(users.rows.find((r:{id:string})=>r.id==='us_aaaa').city,'الرياض')
  const stats = (await user.get('/live/home')).body.stats
  assert.equal(stats.people,2)
  assert.equal(stats.activePeople,1)
  assert.equal(stats.lastVerification,at)
  assert.equal(stats.deliveredCodes,0)
  assert.equal(stats.lastDelivery,undefined)
})

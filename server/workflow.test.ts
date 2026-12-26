import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from './app.js'
import type { Action, Snapshot } from '../shared/model.js'

const draft = {
  category: 'ac',
  details: 'مكيف سبليت ما يبرد',
  area: 'الفناتير',
  when: 'اليوم',
  budget: 450,
  contact: 'call',
}
const bid = { slot: 'بعد ساعة', price: 120, terms: 'شامل الضريبة', kind: 'visit' }

async function setup(t: TestContext, path = ':memory:') {
  let time = Date.UTC(2026, 1, 1)
  const { app, close } = createApp(path, () => new Date(time))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    close()
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port + '/api'
  const post = async (route: string, body: object, status = 200, headers = {}) => {
    const response = await fetch(url + route, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers },
    })
    const data = await response.json()
    assert.equal(response.status, status, JSON.stringify(data))
    if (status >= 400) assert(data.error)
    return data
  }
  const state = async (actor = 'customer'): Promise<Snapshot> =>
    (await fetch(url + '/state?actor=' + actor)).json()
  const job = async (actor?: string) => (await state(actor)).jobs[0]
  const create = async (key = randomUUID()) => {
    const result = await post('/jobs', {
      actor: 'customer',
      key,
      draft,
      recipients: ['ac-1', 'ac-2', 'ac-3'],
    })
    return '/jobs/' + result.id + '/actions'
  }
  const actions =
    (route: string) =>
    (actor: string, action: Action, fields = {}, status = 200) =>
      post(route, { key: randomUUID(), actor, action, ...fields }, status)
  return {
    create,
    job,
    state,
    post,
    actions,
    advance: () => {
      time += 86_400_000
    },
  }
}

test('customer approval, independent provider confirmation and final review', async (t) => {
  const { create, actions, state, job, advance } = await setup(t)
  const act = actions(await create())
  assert.equal((await job()).providers.length, 3)
  await act('ac-1', 'offer', bid)
  const offerId = (await job()).offers[0].id
  await act('customer', 'select', { offerId })
  assert.equal((await job()).status, 'pending')
  assert.equal((await state('ac-2')).jobs.length, 0)
  await act('ac-2', 'confirm', {}, 409)
  await act('ac-1', 'start', {}, 409)
  await act('ac-1', 'confirm')
  advance()
  await act('ac-1', 'start')
  await act('customer', 'cancel', {}, 409)
  await act('ac-1', 'finish')
  assert.equal((await job()).status, 'review')
  await act('customer', 'complete')
  await act('customer', 'dispute', {}, 409)
  assert.equal((await job()).status, 'completed')
  assert.equal((await job('ops')).events.length, 7)
})

test('privacy, validation, no cross-origin writes or external provider actions', async (t) => {
  const { create, actions, state, job, post } = await setup(t)
  await post('/jobs', {}, 403, { origin: 'https://other.example' })
  await post('/jobs', {}, 403, { 'sec-fetch-site': 'cross-site' })
  await post(
    '/jobs',
    { actor: 'customer', draft: { ...draft, details: 'مكيف' }, key: randomUUID(), recipients: ['ac-1'] },
    422,
  )
  const act = actions(await create())
  await act('print-1', 'offer', bid, 403)
  await act('ops', 'cancel', {}, 403)
  await act('ac-1', 'offer', { ...bid, price: -3 }, 400)
  await act('ac-1', 'offer', { ...bid, price: 30.005 }, 400)
  await act('ac-1', 'offer', bid)
  assert.equal((await state('print-1')).jobs.length, 0)
  const other = await job('ac-2')
  assert.equal(other.offers.length, 0)
  assert.equal(other.events.length, 1)
  assert.equal(other.status, 'searching')
  assert.equal(other.draft.budget, undefined)
  assert.equal((await job('ops')).draft.budget, undefined)
  assert.equal(other.draft.contact, undefined)
  assert.equal((await job()).draft.budget, draft.budget)
})

test('negotiation replaces old terms, withdrawal reopens selection, dispute closes execution', async (t) => {
  const { create, actions, job } = await setup(t)
  const act = actions(await create())
  await act('ac-1', 'offer', bid)
  await act('ac-2', 'offer', bid)
  const [old, alternate] = (await job()).offers
  await act('customer', 'negotiate', { offerId: old.id })
  await act('ac-1', 'offer', { ...bid, price: 100 })
  await act('customer', 'select', { offerId: old.id }, 409)
  await act('customer', 'select', { offerId: (await job()).offers[2].id })
  await act('ac-1', 'withdraw')
  assert.equal((await job()).selectedId, null)
  await act('customer', 'select', { offerId: alternate.id })
  await act('ac-2', 'confirm')
  await act('ac-2', 'start')
  await act('customer', 'dispute')
  await act('ac-2', 'finish', {}, 409)
  assert.equal((await job()).status, 'disputed')
})

test('simultaneous retries share one receipt across two connections and changed payloads fail', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tawallaha-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'db.sqlite')
  const one = await setup(t, path)
  const two = await setup(t, path)
  const key = randomUUID()
  const routes = await Promise.all([one.create(key), two.create(key)])
  assert.equal(routes[0], routes[1])
  assert.equal((await one.state()).jobs.length, 1)
  const same = { ...bid, key }
  await Promise.all([
    one.actions(routes[0])('ac-1', 'offer', same),
    two.actions(routes[0])('ac-1', 'offer', same),
  ])
  await one.actions(routes[0])('ac-1', 'offer', { ...same, price: 130 }, 409)
  assert.equal((await one.job()).offers.length, 1)
  assert.equal((await two.job()).events.length, 2)
})

test('unconfirmed offers expire even after selection, cancelled jobs ignore late bids', async (t) => {
  const { create, actions, job, advance } = await setup(t)
  const act = actions(await create())
  await act('ac-1', 'offer', bid)
  await act('customer', 'select', { offerId: (await job()).offers[0].id })
  advance()
  await act('ac-1', 'confirm', {}, 409)
  assert.equal((await job()).offers[0].state, 'expired')
  assert.equal((await job()).status, 'searching')
  await act('customer', 'cancel')
  await act('ac-1', 'offer', bid, 409)
  assert.equal((await job()).status, 'cancelled')
})

test('all invited providers can decline without fabricating an offer', async (t) => {
  const { create, actions, job } = await setup(t)
  const act = actions(await create())
  for (const provider of (await job()).providers) await act(provider, 'decline')
  assert.equal((await job()).status, 'unavailable')
  assert.equal((await job()).offers.length, 0)
})

test('draft review stays private and safety checks run again on direct submission', async (t) => {
  const { job, state, post } = await setup(t)
  const intake = await post('/intake', { text: 'أبي طباعة ٥٠ نسخة A4 ملون في الدفي بكرة الصباح' })
  assert.equal(intake.draft.category, 'print')
  assert.equal(intake.question, undefined)
  assert.equal((await state()).jobs.length, 0)
  const submit = (draft: { category: string; [key: string]: unknown }, status = 200) =>
    post(
      '/jobs',
      {
        actor: 'customer',
        draft,
        key: randomUUID(),
        recipients: [draft.category + '-1', draft.category + '-2'],
      },
      status,
    )
  await submit({ ...draft, details: 'مكيف سبليت شارع الميناء فيه حريق' }, 422)
  const tow = { ...draft, category: 'tow', details: 'سطحة إلى الحويلات' }
  await submit(tow, 422)
  await submit({ ...tow, safe: true })
  await submit({
    ...intake.draft,
    details: intake.draft.details + ' رقمي ٠٥٥١٢٣٤٥٦٧، ميزانيتي 500 ريال',
  })
  assert.equal((await state()).jobs.length, 2)
  assert.equal((await job('tow-1')).draft.category, 'tow')
  const order = await job('print-2')
  assert.equal(order.draft.category, 'print')
  assert.equal(order.draft.details, intake.draft.details)
})

test('competing selections cannot double-book and provider terms preserve fees', async (t) => {
  const { create, actions, job } = await setup(t)
  const act = actions(await create())
  await act('ac-1', 'offer', { ...bid, terms: 'الكشف ٥٠ ريال يشمل الضريبة' })
  await act('ac-2', 'offer', bid)
  const [a, b] = (await job()).offers
  assert.match(a.terms, /50 ريال/)
  const key = randomUUID()
  await act('customer', 'select', { offerId: a.id, key })
  await act('customer', 'select', { offerId: b.id }, 409)
  await act('customer', 'select', { offerId: a.id, key })
  assert.equal((await job()).selectedId, a.id)
  assert.equal((await job()).events.length, 4)
})

test('explicit sharing list survives reload and denies uninvited providers', async (t) => {
  const { post, state, actions } = await setup(t)
  const create = (recipients: string[], status = 200) =>
    post('/jobs', { actor: 'customer', draft, key: randomUUID(), recipients }, status)
  await post('/jobs', { actor: 'customer', key: randomUUID(), draft }, 400)
  await create([], 400)
  await create(['ac-1', 'print-1'], 422)
  await create(['ac-2', 'ac-2'], 422)
  const { id } = await create(['ac-3'])
  assert.equal((await state('ac-1')).jobs.length, 0)
  assert.equal((await state('ac-3')).jobs.length, 1)
  assert.deepEqual((await state()).jobs[0].providers, ['ac-3'])
  await actions('/jobs/' + id + '/actions')('ac-2', 'offer', bid, 403)
})

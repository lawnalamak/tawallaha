import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Snapshot } from '../../shared/contracts/personal'
import { PersonalAccount } from '../../server/personal/account'
import { settle } from '../../server/personal/chat'
import { sha256, type Env, type Storage } from '../../server/personal/env'
import { refreshOffers } from '../../server/personal/partners'
import { createRequest } from '../../server/personal/records'
import { emptyState } from '../../server/personal/state'

function quoteFixture() {
  const state = emptyState()
  const request = createRequest(state, crypto.randomUUID(), 'صيانة', '')
  const batch = crypto.randomUUID()
  state.groups = [{ batch, requestId: request.id, count: 1, until: Date.now() + 3600000 }]
  const offer = {
    batch,
    id: crypto.randomUUID(),
    revision: 1,
    provider: { name: 'فني' },
    price: 100,
    currency: 'SAR',
    priceKind: 'visit',
    start: new Date(Date.now() + 1800000).toISOString(),
    minutes: 30,
    receivedAt: new Date().toISOString(),
    state: 'active',
  }
  const env = {
    PARTNERS: { fetch: async () => Response.json({ results: [offer] }) },
  } as unknown as Env
  return { state, request, offer, env }
}

test('Late reads cannot revive an offer or produce duplicate alerts after withdrawal', async () => {
  const { state, request, offer, env } = quoteFixture()
  assert.equal(await refreshOffers(env, state), true)
  offer.state = 'withdrawn'
  assert.equal(await refreshOffers(env, state), true)
  offer.state = 'active'
  assert.equal(await refreshOffers(env, state), false)
  assert.equal(state.offers[0].state, 'withdrawn')
  assert.equal(state.notifications.length, 1)
  offer.revision++
  assert.equal(await refreshOffers(env, state), true)
  assert.equal(state.offers[0].state, 'active')
  assert.equal(state.notifications.length, 2)
  assert.ok(state.groups)
  state.groups[0].until = Date.now() - 1
  assert.equal(await refreshOffers(env, state), true)
  assert.equal(state.offers[0].state, 'expired')
  assert.equal(request.status, 'received')
  assert.equal(state.groups.length, 0)
})

test('Only prices in the same currency and for the same kind of quote are comparable', async () => {
  const { state, offer, env } = quoteFixture()
  const revise = async (change: Partial<typeof offer>) => {
    Object.assign(offer, change)
    offer.revision++
    assert.equal(await refreshOffers(env, state), true)
    assert.equal(state.offers.length, 1)
    return state.offers[0].previousPrice
  }

  assert.equal(await refreshOffers(env, state), true)
  assert.equal(await revise({ price: 90 }), 100)
  assert.equal(await revise({ minutes: 60 }), 100)
  assert.equal(await revise({ currency: 'USD', price: 25 }), undefined)
  assert.equal(await revise({ price: 20 }), 25)
  assert.equal(await revise({ priceKind: 'total', price: 10 }), undefined)
})

async function quoteAccount() {
  const fixture = quoteFixture()
  const { state, request, offer, env } = fixture
  request.invited = 1
  request.detail = 'صيانة في جدة'
  await refreshOffers(env, state)
  state.approvals.push({
    id: crypto.randomUUID(),
    requestId: request.id,
    offerId: offer.id,
    action: 'book',
    summary: 'حجز',
    shares: [],
    createdAt: new Date().toISOString(),
    state: 'pending',
  })
  const task = {
    id: request.id,
    userId: 'self',
    goal: request.title,
    status: 'open' as const,
    constraints: { city: 'جدة' },
    updatedAt: '2026-01-01T00:00:00Z',
  }
  state.tasks.push(structuredClone(task))
  const secret = crypto.randomUUID()
  state.sessions.push({
    id: crypto.randomUUID(),
    hash: await sha256(secret),
    label: 'web',
    lastSeen: new Date().toISOString(),
  })
  const profile = { id: crypto.randomUUID(), identity: 'test', reviewer: true }
  let reply = ''
  let alarm = 0
  const db = {
    get: async (key: string) => (key === 'profile' ? profile : state),
    list: async () => new Map(),
    put: async (key: string, message: { text: string }) => {
      if (key.startsWith('m:')) reply = message.text
    },
    setAlarm: async (at: number) => {
      alarm = at
    },
  } as unknown as Storage
  const account = new PersonalAccount({ storage: db, blockConcurrencyWhile: (task) => task() }, env)
  async function snapshot() {
    const response = await account.fetch(
      new Request('https://do/snapshot', { method: 'POST', body: JSON.stringify({ secret }) }),
    )
    assert.equal(response.status, 200)
    return (await response.json()) as Snapshot
  }
  async function edit(text: string, district: string) {
    await settle(
      db,
      state,
      { id: crypto.randomUUID(), requestId: request.id, text, attempts: 0 },
      [task],
      {
        ok: true,
        reply: 'تم التعديل',
        sources: [],
        tasks: [
          { ...task, constraints: { ...task.constraints, district }, updatedAt: '2026-01-02T00:00:00Z' },
        ],
      },
    )
    return reply
  }
  return { ...fixture, snapshot, edit, account, scheduled: () => alarm }
}

test('Chat edit immediately retires the old price even through a failed removal and retry', async () => {
  const { state, request, offer, env, edit, account, scheduled, snapshot } = await quoteAccount()
  const operations: unknown[] = []
  let online = false
  env.PARTNERS = {
    fetch: async (req) => {
      operations.push(await req.json())
      return online ? Response.json({ results: [] }) : new Response(null, { status: 503 })
    },
  }
  assert.match(await edit('عدّل الحي إلى الصفا', 'الصفا'), /العروض السابقة/)
  assert.equal(request.detail, 'صيانة في جدة\nعدّل الحي إلى الصفا')
  assert.equal(state.tasks[0].constraints.district, 'الصفا')
  assert.equal(request.invited, undefined)
  assert.equal(request.status, 'received')
  assert.equal(state.approvals[0].state, 'expired')
  assert.equal(state.offers[0].state, 'withdrawn')
  await account.alarm()
  assert.ok(scheduled() > Date.now())
  assert.equal(state.groups?.[0].retired, true)
  assert.equal((await snapshot()).offers[0].state, 'withdrawn')
  online = true
  await account.alarm()
  assert.deepEqual(state.groups, [])
  assert.equal((await snapshot()).offers[0].state, 'withdrawn')
  assert.deepEqual(
    operations,
    Array.from({ length: 3 }, () => ({ op: 'remove', batches: [offer.batch] })),
  )
})

test('No chat edit or withdrawal if the change is blank or a concurrent edit won', async () => {
  const { state, request, edit } = await quoteAccount()
  for (const [text, district] of [
    ['عدّل', '   '],
    ['   ', 'الصفا'],
  ]) {
    assert.doesNotMatch(await edit(text, district), /تم التعديل|عدّلت طلبك/)
  }
  state.tasks[0].updatedAt = '2026-01-03T00:00:00Z'
  request.detail = 'تعديل أحدث'
  assert.doesNotMatch(await edit('عدّل الحي إلى الصفا', 'الصفا'), /تم التعديل|عدّلت طلبك/)
  assert.equal(request.detail, 'تعديل أحدث')
  assert.equal(request.invited, 1)
  assert.equal(state.offers[0].state, 'active')
  assert.equal(state.approvals[0].state, 'pending')
  assert.equal(state.groups?.[0].retired, undefined)
})

test('A failed quote read hides unverified prices until the portal confirms them again', async () => {
  const { env, snapshot, state } = await quoteAccount()
  const portal = env.PARTNERS
  env.PARTNERS = { fetch: async () => new Response(null, { status: 503 }) }
  const offline = await snapshot()
  assert.equal(offline.offers.length, 0)
  assert.notEqual(offline.requests[0].status, 'offers')
  assert.equal(offline.approvals.length, 0)
  env.PARTNERS = portal
  const recovered = await snapshot()
  assert.equal(recovered.offers[0].state, 'active')
  assert.equal(recovered.requests[0].status, 'offers')
  assert.equal(recovered.approvals[0].state, 'pending')
  assert.ok(recovered.revision > offline.revision)
  assert.equal(state.notifications.length, 1)
})

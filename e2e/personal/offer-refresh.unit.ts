import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Env } from '../../server/personal/env'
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

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Env } from '../../server/personal/env'
import { refreshOffers } from '../../server/personal/partners'
import { createRequest } from '../../server/personal/records'
import { emptyState } from '../../server/personal/state'

test('Late reads cannot revive an offer or produce duplicate alerts after withdrawal', async () => {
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
  state.groups[0].until = Date.now() - 1
  assert.equal(await refreshOffers(env, state), true)
  assert.equal(state.offers[0].state, 'expired')
  assert.equal(request.status, 'received')
  assert.equal(state.groups.length, 0)
})

/** What the portal sends the original partner registry, and what it accepts back. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PartnerError } from '../../shared/contracts/partner'
import type { Binding } from './binding'
import { bindingRegistry } from './registry'

const EMAIL = 'new@demo.example'
const partner = {
  id: 'p_1',
  email: EMAIL,
  type: 'company',
  name: 'ورشة',
  city: 'الرياض',
  service: 'نجارة',
}
const input = {
  key: 'key-1',
  email: EMAIL,
  type: 'company',
  name: 'ورشة',
  city: 'الرياض',
  service: 'نجارة',
  consent: true,
} as const

function answering(status: number, body: unknown) {
  const seen: { url: string; method?: string; body: unknown }[] = []
  const binding: Binding = {
    async fetch(url, init) {
      seen.push({ url, method: init.method, body: JSON.parse(String(init.body)) })
      return Response.json(body, { status })
    },
  }
  return { seen, registry: bindingRegistry(binding, { timeoutMs: 200 }) }
}

test('a lookup sends the proven address alone and reads the two facts back', async () => {
  const { seen, registry } = answering(200, { partner: null, listed: true })
  assert.deepEqual(await registry.find(EMAIL), { partner: null, listed: true })
  assert.deepEqual(seen, [
    { url: 'https://wa.internal/v1/partner/find', method: 'POST', body: { email: EMAIL } },
  ])
})

test('a registration sends the key, address, details and consent, and returns the partner', async () => {
  const { seen, registry } = answering(200, { partner })
  assert.deepEqual(await registry.register(input), partner)
  assert.deepEqual(seen, [
    { url: 'https://wa.internal/v1/partner/register', method: 'POST', body: input },
  ])
})

test('a refusal that would reserve an unproven address is not one the portal knows', async () => {
  const { registry } = answering(409, { error: 'possible_duplicate' })
  await assert.rejects(registry.register(input), (e) => !(e instanceof PartnerError))
})

test('known refusals keep their reason', async () => {
  for (const [error, code] of [
    ['already_registered', 'conflict'],
    ['invalid', 'invalid'],
    ['rate_limited', 'rate_limited'],
  ]) {
    const { registry } = answering(409, { error })
    await assert.rejects(registry.register(input), (e) => e instanceof PartnerError && e.code === code)
  }
})

test('anything else leaves the outcome unknown', async () => {
  const unknown = (e: unknown) => !(e instanceof PartnerError)
  for (const [status, body] of [
    [500, { error: 'already_registered' }],
    [409, { error: 'something_new' }],
    [200, { partner: { ...partner, phone: '966500000001' } }],
    [200, { partner: { ...partner, email: 'other@demo.example' } }],
    [200, {}],
  ] as const) {
    await assert.rejects(answering(status, body).registry.register(input), unknown)
  }
  await assert.rejects(
    answering(200, {
      partner: { ...partner, email: 'other@demo.example' },
      listed: false,
    }).registry.find(EMAIL),
    unknown,
  )
  const silent = bindingRegistry({ fetch: () => new Promise(() => {}) }, { timeoutMs: 20 })
  await assert.rejects(silent.find(EMAIL), unknown)
})

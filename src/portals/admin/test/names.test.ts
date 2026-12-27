import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_PASSWORD, DemoAdminApi } from '../src/api/demo.js'


test('the demo hides individuals\' names as the server does, until someone reveals one and says why', async () => {
  const api = new DemoAdminApi({ size: { users: 40, partners: 20, requests: 100 } })
  const { challengeId } = await api.login('staff1@example.test', DEMO_PASSWORD)
  await api.verifyCode(challengeId, api.demoCode(challengeId)!)
  const users = (await api.list('users', { pageSize: 200 })).rows
  assert.ok(users.length > 0 && users.every((u) => !('name' in u)))
  const partners = (await api.list('partners', { pageSize: 200 })).rows
  assert.ok(partners.some((p) => p.kind === 'company' && p.name))
  assert.ok(partners.some((p) => p.kind === 'individual'))
  assert.ok(partners.every((p) => (p.name !== undefined) === (p.kind === 'company')))
  const persons = new Set(partners.filter((p) => p.kind === 'individual').map((p) => p.id))
  for (const request of (await api.list('requests', { pageSize: 200 })).rows) {
    const view = await api.request(request.id)
    assert.equal((view.customer as { name?: string } | undefined)?.name, undefined)
    assert.ok(view.contacts!.every((c) => !persons.has(c.partnerId!) || c.partnerName === undefined))
  }
  assert.ok((await api.revealContact(users[0]!.id, 'customer asked to be called')).name)
})

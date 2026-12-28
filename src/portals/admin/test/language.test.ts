/** The demo's records use the codes the producer sends, so that the console is seen as it will be. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LANGUAGES } from '../../../../shared/contracts/admin/index.js'
import { DemoAdminApi } from '../src/api/demo.js'
import { seed } from '../src/api/seed.js'

const NOW = Date.UTC(2026, 11, 27, 12)

test('demo people and requests carry only the five codes, Bengali among them', () => {
  const db = seed(NOW, { users: 300, partners: 20, requests: 600 })
  const codes = Object.keys(LANGUAGES)
  for (const rows of [db.users, db.requests, db.aiCalls]) assert.deepEqual([...new Set(rows.map((r) => r.language))].sort(), [...codes].sort())
  assert.ok(db.aiCalls.some((c) => c.language === 'ar' && c.dialect !== '-'), 'Arabic calls keep their dialect')
  assert.ok(db.aiCalls.every((c) => c.language === 'ar' || c.dialect === '-'))
})

test('the demo lists filter by a code', async () => {
  const api = new DemoAdminApi({ now: () => NOW, size: { users: 300, partners: 20, requests: 100 } })
  api.demoSignIn('owner')
  const page = await api.list('users', { filters: { language: 'bn' }, pageSize: 200 })
  assert.ok(page.rows.length > 0)
  assert.ok(page.rows.every((u) => u.language === 'bn'))
})

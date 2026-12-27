import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AdminStore } from '../ports.js'

/** Run against any `AdminStore` before binding it: the server's one-time guarantees rest on these. */
export function storeContract(name: string, make: () => AdminStore) {
  test(`${name}: a throwing transaction keeps nothing`, async () => {
    const store = make()
    await assert.rejects(store.transaction(async (tx) => {
      await tx.put('roles', 'viewer', { permissions: [] })
      throw new Error('boom')
    }), /boom/)
    assert.equal(await store.transaction((tx) => tx.get('roles', 'viewer')), undefined)
  })

  test(`${name}: concurrent read-then-write does not lose updates`, async () => {
    const store = make()
    await Promise.all(Array.from({ length: 25 }, () => store.transaction(async (tx) => {
      const row = await tx.get('attempts', 'k')
      await new Promise((resolve) => setImmediate(resolve))
      await tx.put('attempts', 'k', { count: (row?.count ?? 0) + 1, lockedUntil: 0, expiresAt: 0 })
    })))
    assert.equal((await store.transaction((tx) => tx.get('attempts', 'k')))?.count, 25)
  })

  test(`${name}: values are copies, and delete and entries agree`, async () => {
    const store = make()
    const value = { permissions: ['dashboard.view' as const] }
    await store.transaction((tx) => tx.put('roles', 'viewer', value))
    value.permissions.length = 0
    const read = await store.transaction((tx) => tx.get('roles', 'viewer'))
    assert.deepEqual(read?.permissions, ['dashboard.view'])
    read!.permissions.length = 0
    assert.deepEqual(await store.transaction((tx) => tx.entries('roles')), [['viewer', { permissions: ['dashboard.view'] }]])
    await store.transaction((tx) => tx.delete('roles', 'viewer'))
    assert.deepEqual(await store.transaction((tx) => tx.entries('roles')), [])
  })
}

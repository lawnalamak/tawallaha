import type { AdminStore, StoreTx, Table } from './ports.js'

type Data = Map<Table, Map<string, unknown>>

/**
 * For tests and local trials only: everything is lost on restart and one process owns the data. Transactions run
 * one at a time on a private copy that replaces the data only when `run` succeeds.
 */
export function createMemoryStore(): AdminStore {
  let data: Data = new Map()
  let queue: Promise<unknown> = Promise.resolve()

  return {
    transaction<R>(run: (tx: StoreTx) => Promise<R>): Promise<R> {
      const result = queue.then(async () => {
        const draft: Data = structuredClone(data)
        const table = (name: Table) => draft.get(name) ?? draft.set(name, new Map()).get(name)!
        const tx: StoreTx = {
          get: async (name, key) => structuredClone(table(name).get(key)) as never,
          put: async (name, key, value) => void table(name).set(key, structuredClone(value)),
          delete: async (name, key) => void table(name).delete(key),
          entries: async (name) => structuredClone([...table(name)]) as never,
        }
        const value = await run(tx)
        data = draft
        return value
      })
      queue = result.catch(() => undefined)
      return result
    },
  }
}

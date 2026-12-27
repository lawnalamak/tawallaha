import type { AdminStore, StoreTx, Table, Tables } from './ports.js'

// Bind to one private Durable Object for admin identity only. No customer
// messages, browser routes, in-memory fallback or automatic account seeding.
interface StorageTx {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<boolean>
  list<T>(options: { prefix: string; startAfter?: string; limit: number }): Promise<Map<string, T>>
}
interface Storage {
  transaction<R>(run: (tx: StorageTx) => Promise<R>): Promise<R>
}
const prefix = (table: Table) => 'admin/v1/' + table + '/'
const batch = 128

export function createDurableStore(storage: Storage): AdminStore {
  return {
    transaction<R>(run: (tx: StoreTx) => Promise<R>) {
      return storage.transaction(async (raw) => {
        const tx: StoreTx = {
          get: (name, key) => raw.get(prefix(name) + key),
          async put(name, key, value) {
            const id = prefix(name) + key
            if (name === 'audit' && (await raw.get(id)) !== undefined)
              throw new Error('audit is append-only')
            await raw.put(id, value)
          },
          async delete(name, key) {
            if (name === 'audit') throw new Error('audit is append-only')
            await raw.delete(prefix(name) + key)
          },
          async entries<T extends Table>(name: T) {
            const start = prefix(name)
            const result: [string, Tables[T]][] = []
            let cursor: string | undefined
            for (;;) {
              const page = await raw.list<Tables[T]>({
                prefix: start,
                limit: batch,
                ...(cursor ? { startAfter: cursor } : {}),
              })
              for (const [id, record] of page) {
                result.push([id.slice(start.length), record])
                cursor = id
              }
              if (page.size < batch) return result
            }
          },
        }
        return run(tx)
      })
    },
  }
}

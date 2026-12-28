/**
 * The index's storage in memory, for tests: all or nothing, with `list` ordered and bounded as a Durable Object's.
 * It also notes what each reading touched, so a test can show that a page does not load the whole index.
 */
import type { IndexStorage, IndexTx } from '../record-index.js'

export interface Touched {
  /** Every key read one by one. */
  gets: string[]
  /** Every `list`, with how many entries came back. */
  lists: { prefix: string; limit: number | undefined; size: number }[]
}

export function memoryIndex() {
  const data = new Map<string, unknown>()
  let sorted: string[] | undefined
  let broken = false
  let touched: Touched = { gets: [], lists: [] }

  const keys = () => (sorted ??= [...data.keys()].sort())
  /** The first position at or after `key`. */
  const seek = (all: readonly string[], key: string) => {
    let low = 0
    let high = all.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (all[middle]! < key) low = middle + 1
      else high = middle
    }
    return low
  }

  const storage: IndexStorage = {
    async transaction(run) {
      if (broken) throw new Error('storage down')
      // `undefined` marks a deletion until the transaction ends.
      const writes = new Map<string, unknown>()
      const value = (key: string) => (writes.has(key) ? writes.get(key) : data.get(key))
      const tx: IndexTx = {
        get: async <T>(key: string) => {
          touched.gets.push(key)
          return structuredClone(value(key)) as T | undefined
        },
        put: async (key, next) => void writes.set(key, structuredClone(next)),
        delete: async (key) => {
          const had = value(key) !== undefined
          writes.set(key, undefined)
          return had
        },
        list: async <T>({ prefix, start, end, reverse, limit }: { prefix: string; start?: string; end?: string; reverse?: boolean; limit?: number }) => {
          let all = keys()
          if (writes.size) {
            const merged = new Set(all)
            for (const [key, next] of writes) if (next === undefined) merged.delete(key)
            else merged.add(key)
            all = [...merged].sort()
          }
          const from = seek(all, start !== undefined && start > prefix ? start : prefix)
          const stop = seek(all, `${prefix}\uffff`)
          const to = end === undefined ? stop : Math.min(stop, seek(all, end))
          const found = all.slice(from, Math.max(from, to))
          if (reverse) found.reverse()
          const out = new Map(found.slice(0, limit).map((key) => [key, structuredClone(value(key)) as T]))
          touched.lists.push({ prefix, limit, size: out.size })
          return out
        },
      }
      const result = await run(tx)
      for (const [key, next] of writes) {
        if (next === undefined) {
          if (data.delete(key)) sorted = undefined
        } else {
          if (!data.has(key)) sorted = undefined
          data.set(key, next)
        }
      }
      return result
    },
  }

  return {
    storage,
    stored: () => JSON.stringify([...data]),
    keys: () => [...keys()],
    break: () => { broken = true },
    /** Forgets what was touched and returns the new record of it. */
    watch: (): Touched => (touched = { gets: [], lists: [] }),
  }
}

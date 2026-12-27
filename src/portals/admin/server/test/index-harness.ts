/** The index behind both doors, over storage in memory and a clock the test sets. */
import assert from 'node:assert/strict'
import type { PageAsk } from '../../../../../shared/contracts/admin/index.js'
import { recordIndex } from '../record-index.js'
import { memoryIndex } from './memory-index.js'

export const NOW = Date.UTC(2026, 11, 27, 12)
export const T = NOW - 60_000
export const rq = (c = 'a') => `rq_${c.repeat(24)}`
export const us = (c = 'a') => `us_${c.repeat(24)}`
/** A distinct derived id for every number. */
export const letters = (n: number) => [...n.toString(16).padStart(24, '0')].map((c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]).join('')

/** `expected` is the name the reader itself declares for who feeds it; `separate`, an index opened apart from the first. */
export function setup({ strict = false, expected = undefined as string | undefined, separate = false } = {}) {
  const store = memoryIndex()
  let now = NOW
  let index = recordIndex(store.storage, () => now, { strict, expected, separate })
  /** The identity the door is bound under; `undefined` is a binding that declares none. */
  let door: string | undefined = 'test-source'
  /** The producer's identity the binding declares, if it declares one. */
  let declared: string | undefined
  const post = async (body: unknown, path = '/v1/events', method = 'POST') => {
    const response = await index.events(new Request(`https://index${path}`, {
      method, headers: { 'content-type': 'application/json', ...(door && { 'x-admin-source': door }), ...(declared && { 'x-admin-producer': declared }) },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    }))
    return { status: response.status, body: (await response.json()) as { results?: string[] } }
  }
  const send = async (...events: unknown[]) => (await post({ events })).body.results!
  /** Every event, in batches the door accepts. */
  const feed = async (events: unknown[]) => {
    for (let from = 0; from < events.length; from += 100) {
      const results = await send(...events.slice(from, from + 100))
      assert.ok(results.every((r) => r === 'applied'), results.find((r) => r !== 'applied'))
    }
  }
  const call = async (path: string, body: unknown, method = 'POST') => {
    const response = await index.read(new Request(`https://index/v1/${path}`, {
      method, headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    }))
    return { status: response.status, body: (await response.json()) as any }
  }
  const read = (resource: string, ask: Partial<PageAsk> = {}) =>
    call(`${resource}/query`, { filters: {}, order: 'created', dir: 'desc', limit: 200, ...ask })
  const rows = async (resource: string, ask: Partial<PageAsk> = {}) => (await read(resource, ask)).body.rows as any[]
  return {
    ...store, post, send, feed, call, read, rows, at: (time: number) => { now = time },
    from: (identity: string | undefined, producer?: string) => { door = identity; declared = producer },
    /** The same storage behind a new object, as after a restart. */
    restart: (mode: { strict?: boolean; expected?: string; separate?: boolean } = { strict, expected, separate }) => { index = recordIndex(store.storage, () => now, mode) },
  }
}

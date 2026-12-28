import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../../../shared/contracts/admin/index.js'
import { bindingSources } from '../binding.js'
import type { PagedSource, Sources } from '../ports.js'

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init.headers } })
const binding = (answer: (request: Request) => Response | Promise<Response>) => {
  const asked: Request[] = []
  return { asked, fetch: async (request: Request) => (asked.push(request), answer(request)) }
}
const ALL = 'requests,users,partners,requestDetail'
const partners = (sources: Sources) => (sources.partners as () => Promise<unknown>)()

test('without a binding, or with nothing declared, there is no source at all', () => {
  assert.deepEqual(bindingSources(undefined, ALL), {})
  const other = binding(() => json({}))
  assert.deepEqual(bindingSources(other), {})
  assert.deepEqual(bindingSources(other, ''), {})
  assert.equal(other.asked.length, 0)
})

test('only what is declared becomes a source, and an unknown word declares nothing', () => {
  assert.deepEqual(Object.keys(bindingSources(binding(() => json({})), ' partners , costs,Requests')), ['partners'])
  assert.deepEqual(Object.keys(bindingSources(binding(() => json({})), ALL)), ['requests', 'users', 'partners', 'requestDetail', 'index'])
})

test('which index the records come from is asked only where records do, as a bare GET', async () => {
  const other = binding(() => json({ separate: false }))
  // Partners come from their own directory, and the word itself declares nothing.
  assert.equal(bindingSources(other, 'partners,requestDetail,index').index, undefined)
  for (const served of ['requests', 'users']) await bindingSources(other, served).index!()
  assert.deepEqual(other.asked.map((r) => `${r.method} ${r.url}`), ['GET https://admin-read/v1/index', 'GET https://admin-read/v1/index'])
  assert.equal(other.asked[0]!.body, null)
})

test('requests and people are asked for a page or for numbers, and the question is all that is sent', async () => {
  const other = binding(() => json({ rows: [], asOf: 1, since: 0 }))
  const sources = bindingSources(other, ALL)
  const ask = { filters: { city: 'أبها' }, order: 'created', dir: 'desc', limit: 25 } as const
  const windows = { current: { from: 1, to: 2 }, previous: { from: 0, to: 1 }, days: { from: 0, to: 2 }, offsetMinutes: 180 }
  for (const source of [sources.requests!, sources.users!] as PagedSource<unknown>[]) {
    await source.page(ask)
    await source.figures(windows)
  }
  assert.deepEqual(other.asked.map((r) => `${r.method} ${r.url}`), [
    'POST https://admin-read/v1/requests/query', 'POST https://admin-read/v1/requests/figures',
    'POST https://admin-read/v1/users/query', 'POST https://admin-read/v1/users/figures',
  ])
  assert.deepEqual([await other.asked[0]!.json(), await other.asked[1]!.json()], [ask, windows])
  for (const request of other.asked) {
    assert.deepEqual([...request.headers.keys()].sort(), ['accept', 'content-type'])
    assert.equal(request.redirect, 'manual')
  }
})

test('partners and one request\'s detail are bare GETs of their own paths', async () => {
  const other = binding(() => json({ rows: [], asOf: 1, since: 0 }))
  const sources = bindingSources(other, ALL)
  await (sources.partners as () => Promise<unknown>)()
  await sources.requestDetail!('rq_abc')
  assert.deepEqual(other.asked.map((r) => `${r.method} ${r.url}`), [
    'GET https://admin-read/v1/partners', 'GET https://admin-read/v1/requests/rq_abc',
  ])
  for (const request of other.asked) {
    assert.deepEqual([...request.headers.keys()], ['accept'])
    assert.equal(request.body, null)
    assert.equal(request.redirect, 'manual')
  }
})

test('an id cannot leave its own path', async () => {
  const other = binding(() => json({}))
  await bindingSources(other, ALL).requestDetail!('../users?x=1#y')
  assert.equal(other.asked[0]!.url, 'https://admin-read/v1/requests/..%2Fusers%3Fx%3D1%23y')
})

test('anything but a small JSON 200 is a failed source', async () => {
  const cases: [string, () => Response | Promise<Response>][] = [
    ['server error', () => json({ rows: [] }, { status: 500 })],
    ['not found', () => json({}, { status: 404 })],
    ['partial content', () => json({}, { status: 206 })],
    ['redirect', () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })],
    ['html', () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })],
    ['no type', () => new Response(new Uint8Array([123, 125]))],
    ['not json', () => json('{"rows":[')],
    ['empty', () => json('')],
    ['not utf-8', () => new Response(new Uint8Array([34, 0xff, 34]), { headers: { 'content-type': 'application/json' } })],
    ['too large', () => json(`"${'x'.repeat(200)}"`)],
    ['rejected', () => Promise.reject(new Error('down'))],
  ]
  for (const [name, answer] of cases)
    await assert.rejects(partners(bindingSources(binding(answer), ALL, { maxBytes: 100 })), name)
})

test('a body that never ends is cut off at the limit', async () => {
  let cancelled = false
  const endless = () => new Response(new ReadableStream({
    pull: (controller) => controller.enqueue(new Uint8Array(64).fill(32)),
    cancel: () => void (cancelled = true),
  }), { headers: { 'content-type': 'application/json' } })
  await assert.rejects(partners(bindingSources(binding(endless), ALL, { maxBytes: 1000 })), /too large/)
  assert.equal(cancelled, true)
})

test('a silent source is given up on and its call aborted', async () => {
  let signal: AbortSignal | undefined
  const silent = binding((request) => {
    signal = request.signal
    return new Promise<Response>((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)))
  })
  const hold = setTimeout(() => {}, 2_000)
  await assert.rejects(partners(bindingSources(silent, ALL, { timeoutMs: 20 })))
  clearTimeout(hold)
  assert.equal(signal?.aborted, true)
})

test('a source that answers 501 has no producer yet: not connected, rather than failed', async () => {
  const sources = bindingSources(binding(() => json({}, { status: 501 })), ALL)
  await assert.rejects(partners(sources), (error: unknown) => error instanceof ApiError && error.code === 'not_connected')
  await assert.rejects(partners(bindingSources(binding(() => json({}, { status: 503 })), ALL)), (error: unknown) => !(error instanceof ApiError))
})

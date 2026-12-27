import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../../../shared/contracts/admin/index.js'
import { bindingSources } from '../binding.js'

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init.headers } })
const binding = (answer: (request: Request) => Response | Promise<Response>) => {
  const asked: Request[] = []
  return { asked, fetch: async (request: Request) => (asked.push(request), answer(request)) }
}
const ALL = 'requests,users,partners,requestDetail'

test('without a binding, or with nothing declared, there is no source at all', () => {
  assert.deepEqual(bindingSources(undefined, ALL), {})
  const other = binding(() => json({}))
  assert.deepEqual(bindingSources(other), {})
  assert.deepEqual(bindingSources(other, ''), {})
  assert.equal(other.asked.length, 0)
})

test('only what is declared becomes a source, and an unknown word declares nothing', () => {
  assert.deepEqual(Object.keys(bindingSources(binding(() => json({})), ' partners , costs,Requests')), ['partners'])
  assert.deepEqual(Object.keys(bindingSources(binding(() => json({})), ALL)), ['requests', 'users', 'partners', 'requestDetail'])
})

test('each source is a bare GET of its own path', async () => {
  const other = binding(() => json({ rows: [], asOf: 1, since: 0 }))
  const sources = bindingSources(other, ALL)
  assert.deepEqual(await sources.requests!(), { rows: [], asOf: 1, since: 0 })
  await sources.users!()
  await sources.partners!()
  await sources.requestDetail!('rq_abc')
  assert.deepEqual(other.asked.map((r) => `${r.method} ${r.url}`), [
    'GET https://admin-read/v1/requests', 'GET https://admin-read/v1/users', 'GET https://admin-read/v1/partners', 'GET https://admin-read/v1/requests/rq_abc',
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
    await assert.rejects(bindingSources(binding(answer), ALL, { maxBytes: 100 }).requests!(), name)
})

test('a body that never ends is cut off at the limit', async () => {
  let cancelled = false
  const endless = () => new Response(new ReadableStream({
    pull: (controller) => controller.enqueue(new Uint8Array(64).fill(32)),
    cancel: () => void (cancelled = true),
  }), { headers: { 'content-type': 'application/json' } })
  await assert.rejects(bindingSources(binding(endless), ALL, { maxBytes: 1000 }).requests!(), /too large/)
  assert.equal(cancelled, true)
})

test('a silent source is given up on and its call aborted', async () => {
  let signal: AbortSignal | undefined
  const silent = binding((request) => {
    signal = request.signal
    return new Promise<Response>((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)))
  })
  const hold = setTimeout(() => {}, 2_000)
  await assert.rejects(bindingSources(silent, ALL, { timeoutMs: 20 }).requests!())
  clearTimeout(hold)
  assert.equal(signal?.aborted, true)
})

test('a source that answers 501 has no producer yet: not connected, rather than failed', async () => {
  const sources = bindingSources(binding(() => json({}, { status: 501 })), ALL)
  await assert.rejects(sources.requests!(), (error: unknown) => error instanceof ApiError && error.code === 'not_connected')
  await assert.rejects(bindingSources(binding(() => json({}, { status: 503 })), ALL).requests!(), (error: unknown) => !(error instanceof ApiError))
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directoryReader } from '../directory-read.js'
import { opaque } from '../redact.js'

const THREAD = 'ab12'.repeat(16)
/** An entry as the WhatsApp directory keeps it: more than the console may have. */
const entry = (over: object = {}) => ({
  id: THREAD, name: 'SECRET-NAME', city: 'الجبيل', service: 'سباكة', key: 'SECRET-KEY', allowContact: true,
  expires: Date.now() + 60_000, ...over,
})

function reader(answer: () => unknown = () => [entry()]) {
  const asked: unknown[] = []
  const entrypoint = directoryReader(async (env: string, command) => {
    asked.push([env, command])
    return answer()
  })
  const call = async (path = '/v1/partners', method = 'GET') => {
    const response = await entrypoint.fetch(new Request(`https://admin-read${path}`, { method }), 'ENV')
    const text = await response.text()
    return { status: response.status, type: response.headers.get('content-type'), text, body: text ? JSON.parse(text) : undefined }
  }
  return { asked, call }
}

test('only a GET of the partners is answered, and nothing else touches the directory', async () => {
  const { call, asked } = reader()
  for (const path of ['/v1/requests', '/v1/users', '/v1/requests/rq_abcd', '/v1/partners/pt_a', '/', '/directory'])
    assert.equal((await call(path)).status, 404, path)
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await call('/v1/partners', method)).status, 404, method)
  assert.equal(asked.length, 0)
})

test('the directory is only ever asked to list, naming no one', async () => {
  const { call, asked } = reader()
  await call()
  assert.equal(asked.length, 1)
  const [env, command] = asked[0] as [string, { op: string; owner: string; summary: string }]
  assert.equal(env, 'ENV')
  assert.deepEqual(Object.keys(command).sort(), ['op', 'owner', 'summary'])
  assert.deepEqual([command.op, command.owner], ['list', ''])
  assert.match(command.summary, /الرياض/)
})

test('city, service and availability leave under an id of their own, never the name, key or chat id', async () => {
  const other = 'cd34'.repeat(16)
  const { call } = reader(() => [entry(), entry({ id: other, city: 'الدمام', service: 'نقل أثاث' })])
  const first = await call()
  assert.equal(first.status, 200)
  assert.equal(first.type, 'application/json')
  for (const secret of ['SECRET', THREAD, other, THREAD.slice(0, 24)]) assert.ok(!first.text.includes(secret), secret)
  const [a, b] = first.body.rows
  assert.deepEqual(a, { id: a.id, city: 'الجبيل', services: ['سباكة'], available: true })
  assert.deepEqual([b.city, b.services], ['الدمام', ['نقل أثاث']])
  assert.ok(opaque(a.id) && opaque(b.id) && a.id !== b.id, `${a.id} ${b.id}`)
  assert.equal((await call()).body.rows[0].id, a.id, 'the same partner keeps its id')
})

test('the answer says it is a part of the directory, as of now', async () => {
  const before = Date.now()
  const { body } = await reader(() => []).call()
  assert.deepEqual([body.rows, body.partial], [[], true])
  assert.ok(body.asOf >= before && body.since === body.asOf)
})

test('a directory that cannot be read, or answers something else, is refused without detail', async () => {
  const cases: Record<string, () => unknown> = {
    'throws': () => { throw new Error('SECRET-DETAIL') },
    'not a list': () => ({ error: 'SECRET-DETAIL' }),
    'no city': () => [entry({ city: undefined })],
    'no service': () => [entry({ service: 7 })],
    'no id': () => [entry({ id: '' })],
    'no expiry': () => [entry({ expires: undefined })],
    'null entry': () => [null],
  }
  for (const [name, answer] of Object.entries(cases)) {
    const reply = await reader(answer).call()
    assert.equal(reply.status, 503, name)
    assert.ok(!reply.text.includes('SECRET'), name)
  }
})

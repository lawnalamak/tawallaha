/** ما يُعرض قبل تأكيد الجلسة، وما يُزال من بقايا المحاكي عند الترقية. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextToSend, unclaimed, visible, type Queued } from '../../src/portals/personal/data/outbox'
import { simulatorLeftovers, splitOutbox } from '../../src/portals/personal/data/upgrade'

const item = (id: string, owner?: string, files: string[] = []): Queued => ({
  id,
  type: 'message.send',
  text: id,
  at: '2027-01-10T08:00:00Z',
  owner,
  attachments: files.map((f) => ({ id: f, kind: 'image' as const, name: f })),
})
const ids = (list: Queued[]) => list.map((q) => q.id)

test('قبل تأكيد الجلسة لا تظهر رسائل آخر حساب، إلا ما كُتب في هذه الصفحة', () => {
  const queue = [item('guest'), item('old', 'a'), item('typed', 'a')]
  assert.deepEqual(ids(visible(queue, 'a', false)), ['guest'])
  assert.deepEqual(ids(visible(queue, 'a', false, new Set(['typed']))), ['guest', 'typed'])
  assert.deepEqual(ids(visible(queue, 'a', true)), ['old', 'typed'])
  assert.deepEqual(ids(visible(queue, 'b', true, new Set(['typed']))), [])
})

test('المكتوب بعد انتهاء جلسة حساب لا يراه غيره ولا يأخذه', () => {
  const queue = [{ ...item('late'), after: 'a' }, item('guest')]
  assert.deepEqual(ids(unclaimed(queue, 'a')), ['late', 'guest'])
  assert.deepEqual(ids(unclaimed(queue, 'b')), ['guest'])
  assert.deepEqual(ids(visible(queue, 'b', true, new Set(['late']))), [])
  // قبل تأكيد الجلسة لا يظهر إلا لمن كتبه في هذه الصفحة.
  assert.deepEqual(ids(visible(queue, null, false)), ['guest'])
  assert.deepEqual(ids(visible(queue, null, false, new Set(['late']))), ['late', 'guest'])
  // ولا يُرسل وحده لأحد.
  assert.equal(nextToSend([queue[0]], 'a', true), undefined)
  assert.equal(nextToSend([queue[0]], null, true), undefined)
})

const REAL = '3f2b8c1e-4d5a-4e6f-9a7b-1c2d3e4f5a6b'

test('الترقية من المحاكي تبقي ما للحساب الحقيقي وحده', () => {
  const clean = simulatorLeftovers(
    new Map<string, unknown>([
      ['demo:state', {}],
      ['demo:state:demo-email-x', {}],
      ['demo:session', 'demo-email-x'],
      ['owner', 'demo-account'],
      ['outbox', [item('sim', 'demo-account', ['s1']), item('guest'), item('real', REAL, ['r1'])]],
      ['draft', { text: 'مثال', attachments: [] }],
      ['draft:demo-account', { text: 'x', attachments: [] }],
      ['draft:' + REAL, { text: 'y', attachments: [{ id: 'r2' }] }],
      ['blob:s1', 1],
      ['blob:r1', 1],
      ['blob:r2', 1],
    ]),
  )
  assert.deepEqual(clean.remove.sort(), [
    'blob:s1',
    'demo:session',
    'demo:state',
    'demo:state:demo-email-x',
    'draft',
    'draft:demo-account',
    'owner',
  ])
  assert.deepEqual(
    clean.put.map(([key, value]) => [key, ids(value as Queued[])]),
    [['outbox', ['real']]],
  )
})

test('جهاز لم يشغّل المحاكي لا يُمس', () => {
  const clean = simulatorLeftovers(
    new Map<string, unknown>([
      ['owner', REAL],
      ['outbox', [item('guest'), item('mine', REAL)]],
      ['draft', { text: 'مسودتي', attachments: [] }],
      ['blob:z', 1],
    ]),
  )
  assert.deepEqual(clean, { remove: [], put: [] })
})

test('الصندوق بمفتاح لكل رسالة: يزال ما للمحاكي ويبقى مرفق الحساب الحقيقي', () => {
  const clean = simulatorLeftovers(
    new Map<string, unknown>([
      ['demo:state', {}],
      ['owner', REAL],
      ['outbox:sim', item('sim', 'demo-account', ['s1'])],
      ['outbox:real', item('real', REAL, ['r1'])],
      ['blob:s1', 1],
      ['blob:r1', 1],
    ]),
  )
  assert.deepEqual(clean.remove.sort(), ['blob:s1', 'demo:state', 'outbox:sim'])
  assert.deepEqual(clean.put, [])
})

test('قائمة الصندوق القديمة تصير مفتاحًا لكل رسالة', () => {
  assert.deepEqual(
    splitOutbox([item('one', REAL), item('two')]).map(([key, value]) => [key, value.id]),
    [
      ['outbox:one', 'one'],
      ['outbox:two', 'two'],
    ],
  )
})

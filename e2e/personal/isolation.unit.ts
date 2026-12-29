/** ما يُعرض قبل تأكيد الجلسة، وما يُزال من بقايا المحاكي عند الترقية. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  nextToSend,
  owns,
  unclaimed,
  visible,
  type Queued,
} from '../../src/portals/personal/data/outbox'
import { adoptGuest, simulatorLeftovers, splitOutbox } from '../../src/portals/personal/data/upgrade'

const item = (id: string, owner?: string, files: string[] = []): Queued => ({
  id,
  type: 'message.send',
  text: id,
  at: '2027-01-10T08:00:00Z',
  owner,
  // ما تكتبه هذه النسخة دون جلسة يحمل علامة الضيف؛ ما لا علامة له ولا حساب مجهول.
  guest: owner ? undefined : true,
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

test('الترقية لا تمسح مرفق مسودة محادثة طلب لحساب حقيقي', () => {
  const clean = simulatorLeftovers(
    new Map<string, unknown>([
      ['demo:state', {}],
      [
        'draft:' + REAL,
        { text: '', attachments: [], threads: { r1: { text: '', attachments: [{ id: 't1' }] } } },
      ],
      ['blob:t1', 1],
    ]),
  )
  assert.deepEqual(clean.remove, ['demo:state'])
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

test('ما لا حساب له ولا علامة ضيف مجهول: لا يُعرض ولا يُرسل ولا يؤخذ ولا يمسحه خروج', () => {
  const queue = [{ ...item('unknown'), guest: undefined }]
  for (const identity of ['a', null]) {
    for (const verified of [true, false]) {
      assert.deepEqual(visible(queue, identity, verified), [])
      assert.equal(nextToSend(queue, identity, verified), undefined)
    }
    assert.deepEqual(unclaimed(queue, identity), [])
    assert.equal(owns(queue[0], identity), false)
  }
})

test('الترقية على جهاز لم يدخله حساب: ما كتبه الضيف يبقى له', () => {
  const draft = { text: 'مسودة ضيف', attachments: [] }
  const old = { ...item('old'), guest: undefined }
  const { remove, put } = adoptGuest(
    new Map<string, unknown>([
      ['outbox:old', old],
      ['draft', draft],
    ]),
  )
  assert.deepEqual(remove, ['draft'])
  assert.deepEqual(put, [
    ['outbox:old', { ...old, guest: true }],
    ['draft.guest', draft],
  ])
})

test('الترقية على جهاز دخله حساب: ما لا صاحب له يُعزل بمفتاح لا تقرؤه النسخة القديمة، ولا يُمسح', () => {
  const unknown = { ...item('old'), guest: undefined }
  const draft = { text: 'مجهولة', attachments: [] }
  for (const trace of [
    ['owner', null],
    ['owner', REAL],
    ['ended', REAL],
    ['draft:' + REAL, { text: 'x', attachments: [] }],
    ['outbox:mine', item('mine', REAL)],
    ['outbox:late', { ...item('late'), guest: undefined, after: REAL }],
  ] as [string, unknown][]) {
    const { remove, put } = adoptGuest(
      new Map<string, unknown>([['outbox:old', unknown], ['draft', draft], trace]),
    )
    assert.deepEqual(remove.sort(), ['draft', 'outbox:old'], trace[0])
    // القيم كما هي تحت مفاتيح لا يقرؤها أحد، ولا يُمس غيرها.
    assert.deepEqual(
      put.map(([, value]) => value),
      [unknown, draft],
    )
    assert.equal(put[0][0], 'unknown:outbox:old')
    assert.match(put[1][0], /^unknown:draft:/)
  }
})

test('جهاز بلا بقايا من نسخة سابقة لا يُمس', () => {
  assert.deepEqual(
    adoptGuest(
      new Map<string, unknown>([
        ['owner', REAL],
        ['draft.guest', { text: 'ضيف', attachments: [] }],
        ['outbox:guest', item('guest')],
        ['outbox:mine', item('mine', REAL)],
      ]),
    ),
    { remove: [], put: [] },
  )
})

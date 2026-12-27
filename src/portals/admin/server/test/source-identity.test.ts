/**
 * The index holds one source's records. A source with another identity would name the same people and requests
 * otherwise, so its events are refused: nothing of theirs is stored, nothing held is removed, and no counter is given
 * until the first source vouches again. The producer keeps what is refused and sends it later (409).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COVERAGE_LASTS_MS } from '../../../../../shared/contracts/admin/index.js'
import { indexInUse, indexNamed } from '../record-index.js'
import { NOW, rq, setup, T, us } from './index-harness.js'

const person = (c: string, version = T) => ({ type: 'upsert', resource: 'users', version, record: { id: us(c), createdAt: T } })
const request = (c: string, of: string, version = T, status = 'contacting') =>
  ({ type: 'upsert', resource: 'requests', version, record: { id: rq(c), userId: us(of), status, createdAt: T } })
const promise = (version: number) => ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version, complete: true, since: 0 }))
const FINGERPRINT = `sr_${'a'.repeat(24)}`

/** A source `old` with one person and request, promised complete. */
async function fed(extra: object = {}) {
  const index = setup()
  index.from('old')
  assert.equal((await index.post({ events: [person('a'), request('a', 'a'), ...promise(T)], ...extra })).status, 200)
  return index
}
const listed = async (index: ReturnType<typeof setup>, resource = 'requests') => (await index.read(resource)).body
const everything = (index: ReturnType<typeof setup>) => index.rows('requests').then(async (r) => JSON.stringify([r, await index.rows('users')]))

test('another source is refused whole: nothing of its batch is stored and nothing held changes', async () => {
  const index = await fed()
  const held = await everything(index)
  index.at(NOW + 1000)
  index.from('new')
  // The same request id under another person: what a moved conversation would send.
  const refused = await index.post({ events: [person('b', T + 500), request('a', 'b', T + 500, 'cancelled'), ...promise(T + 500)] })
  assert.deepEqual([refused.status, refused.body], [409, { refused: 'other' }])
  assert.equal(await everything(index), held)
  assert.deepEqual((await listed(index, 'users')).rows.map((r: any) => r.id), [us('a')])
})

test('after a refusal no counter is given, the reason is said, and the first source restores them by vouching again', async () => {
  const index = await fed()
  assert.equal((await listed(index)).partial, undefined)
  index.at(NOW + 1000)
  index.from('new')
  await index.post({ events: [person('b')] })
  const stopped = await listed(index)
  assert.deepEqual([stopped.partial, stopped.counts, stopped.stopped], [true, undefined, { reason: 'other', at: NOW + 1000 }])
  const day = { from: NOW - 86_400_000, to: NOW + 86_400_000 }
  const figures = (await index.call('requests/figures', { current: day, previous: day, days: day, offsetMinutes: 180 })).body
  assert.deepEqual([figures.partial, figures.stopped], [true, { reason: 'other', at: NOW + 1000 }])
  // An old promise sent again says nothing new.
  index.from('old')
  index.at(NOW + 2000)
  assert.deepEqual(await index.send(...promise(T)), ['duplicate', 'duplicate'])
  assert.equal((await listed(index)).partial, true)
  assert.deepEqual(await index.send(...promise(NOW + 2000)), ['applied', 'applied'])
  const back = await listed(index)
  assert.deepEqual([back.partial, back.counts], [undefined, { contacting: 1 }])
  // Still said while it may be going on, and forgotten an hour after the last refusal.
  assert.ok(back.stopped)
  index.at(NOW + 1000 + COVERAGE_LASTS_MS + 1)
  assert.equal((await listed(index)).stopped, undefined)
})

test('a door that declares no identity imports nothing, even into an empty index, and says so', async () => {
  const index = setup()
  index.from(undefined)
  assert.deepEqual((await index.post({ events: [person('a')] })).body, { refused: 'undeclared' })
  const page = await listed(index, 'users')
  assert.deepEqual([page.rows, page.partial, page.stopped], [[], true, { reason: 'undeclared', at: NOW }])
  // It pinned nothing: the first declared source is taken.
  index.from('old')
  assert.deepEqual(await index.send(person('a')), ['applied'])
})

test('the pinned identity outlives a restart, and repeats of the refused batch change nothing', async () => {
  const index = await fed()
  const held = await everything(index)
  index.restart()
  index.from('new')
  for (let i = 0; i < 3; i++) assert.equal((await index.post({ events: [person('b', T + i)] })).status, 409)
  assert.equal(await everything(index), held)
  index.from('old')
  assert.deepEqual(await index.send(person('a'), request('a', 'a')), ['duplicate', 'duplicate'])
  assert.equal(await everything(index), held)
})

test("a producer that names itself is held to it, though the binding's name was copied with its settings", async () => {
  const index = await fed({ source: FINGERPRINT })
  for (const source of [`sr_${'b'.repeat(24)}`, undefined, 'anything else', 966500000000]) {
    const reply = await index.post({ events: [person('b', T + 1)], ...(source !== undefined && { source }) })
    assert.deepEqual([reply.status, reply.body], [409, { refused: 'other' }], String(source))
  }
  assert.equal((await index.post({ events: [person('a', T + 1)], source: FINGERPRINT })).status, 200)
})

test('a producer that begins to name itself is pinned from then, and a name not in the agreed form is not taken', async () => {
  const index = await fed()
  assert.equal((await index.post({ events: [person('a', T + 1)], source: '0500000000' })).status, 409)
  assert.equal((await index.post({ events: [person('a', T + 1)], source: FINGERPRINT })).status, 200)
  assert.equal((await index.post({ events: [person('a', T + 2)] })).status, 409)
})

test('a batch with nothing acceptable in it pins no one', async () => {
  const index = setup()
  index.from('faulty')
  assert.deepEqual(await index.send({ type: 'upsert', resource: 'users', version: T, record: { id: 'U-1' } }), ['rejected'])
  index.from('old')
  assert.deepEqual(await index.send(person('a')), ['applied'])
})

test('no answer and no stored note carries the other source', async () => {
  const index = await fed()
  index.from('secret-other-source')
  await index.post({ events: [person('b'), request('b', 'b')], source: `sr_${'c'.repeat(24)}` })
  const said = JSON.stringify([await listed(index), await listed(index, 'users')])
  for (const secret of ['secret-other-source', 'cccc', us('b'), rq('b')]) assert.ok(!said.includes(secret), secret)
})

test('a new source is never taken by itself: not after many tries, a long silence or a restart', async () => {
  const index = await fed()
  const held = await everything(index)
  for (const days of [0, 1, 30, 400]) {
    index.at(NOW + days * 86_400_000)
    index.restart()
    index.from('new')
    for (let i = 0; i < 20; i++) assert.equal((await index.post({ events: [person('b', T + i)] })).status, 409, `${days} days`)
  }
  assert.equal(await everything(index), held)
})

const OTHER = `sr_${'b'.repeat(24)}`
/** A batch of one person from a producer that says `source`, or says nothing. */
const sends = (index: ReturnType<typeof setup>, source?: string, c = 'a', version = T) =>
  index.post({ events: [person(c, version)], ...(source !== undefined && { source }) })
const answer = (reply: { status: number; body: any }) => [reply.status, reply.body.refused]

test('a binding that declares the producer holds it to that from the first batch, in either mode', async () => {
  for (const strict of [false, true]) {
    const index = setup({ strict, expected: 'wa' })
    index.from('wa', FINGERPRINT)
    // The settings copied to another Worker: its producer says otherwise, even to an empty index.
    assert.deepEqual(answer(await sends(index, OTHER)), [409, 'mismatch'])
    assert.deepEqual(await index.rows('users'), [])
    assert.equal((await sends(index, FINGERPRINT)).status, 200)
    assert.deepEqual(answer(await sends(index, OTHER, 'b')), [409, 'mismatch'])
    assert.equal((await index.rows('users')).length, 1)
  }
})

test('without the strict mode an older producer, which says nothing, is taken as before', async () => {
  const index = setup()
  index.from('wa', FINGERPRINT)
  assert.equal((await sends(index)).status, 200)
  // And a copy of an older one is not told apart: the limit of the optional check.
  assert.equal((await sends(index, undefined, 'b')).status, 200)
})

test('the strict mode refuses a producer that says nothing, and keeps nothing of it', async () => {
  const index = setup({ strict: true, expected: 'wa' })
  index.from('wa', FINGERPRINT)
  assert.deepEqual(answer(await sends(index)), [409, 'missing'])
  assert.deepEqual(await index.rows('users'), [])
  // The producer kept the batch: the same one is taken once it says who it is.
  assert.equal((await sends(index, FINGERPRINT)).status, 200)
})

test('the strict mode refuses until the binding declares the producer, and offers the owner what to declare', async () => {
  const index = setup({ strict: true, expected: 'wa' })
  index.from('wa')
  assert.deepEqual(answer(await sends(index, FINGERPRINT)), [409, 'unconfirmed'])
  const page = (await index.read('users')).body
  assert.deepEqual([page.rows, page.stopped], [[], { reason: 'unconfirmed', at: NOW, offered: FINGERPRINT }])
  // Nothing is taken by itself, however often it is sent.
  for (let i = 0; i < 5; i++) assert.equal((await sends(index, FINGERPRINT)).status, 409)
  index.from('wa', FINGERPRINT)
  assert.equal((await sends(index, FINGERPRINT)).status, 200)
})

test('turning the strict mode on keeps what is held and asks the same producer to say who it is', async () => {
  const index = setup()
  index.from('wa')
  assert.equal((await sends(index)).status, 200)
  const held = await index.rows('users')
  index.restart({ strict: true, expected: 'wa' })
  assert.deepEqual(answer(await sends(index, undefined, 'b')), [409, 'missing'])
  assert.deepEqual(await index.rows('users'), held)
  index.from('wa', FINGERPRINT)
  assert.equal((await sends(index, FINGERPRINT, 'b')).status, 200)
})

test('only an unconfirmed producer is offered: a refused other one is never named', async () => {
  const index = setup({ strict: true, expected: 'wa' })
  index.from('wa', FINGERPRINT)
  await sends(index, FINGERPRINT)
  for (const [door, declared, source] of [['wa', FINGERPRINT, OTHER], ['copy', OTHER, OTHER], ['wa', undefined, OTHER]] as const) {
    index.from(door, declared)
    assert.equal((await sends(index, source, 'b')).status, 409)
    const said = JSON.stringify((await index.read('users')).body)
    assert.ok(!said.includes(OTHER) && !said.includes('copy'), said)
  }
})

test('a declared producer that is not in the agreed form refuses everything', async () => {
  const index = setup()
  index.from('wa', 'not-a-fingerprint')
  assert.deepEqual(answer(await sends(index, FINGERPRINT)), [409, 'mismatch'])
  assert.deepEqual(answer(await sends(index)), [409, 'mismatch'])
})

/** The door's name is what the producer's deployment says; the expected one is the reader's own, and is not. */
test('a mistyped name on the very first binding is refused before anything is pinned, in either mode', async () => {
  for (const strict of [false, true]) {
    const index = setup({ strict, expected: 'tawallaha-wa' })
    const identity = strict ? [FINGERPRINT, FINGERPRINT] as const : [undefined, undefined] as const
    index.from('tawallaha-w', identity[0])
    for (let i = 0; i < 3; i++) assert.deepEqual(answer(await sends(index, identity[1])), [409, 'misnamed'])
    const page = (await index.read('users')).body
    assert.deepEqual([page.rows, page.partial, page.stopped], [[], true, { reason: 'misnamed', at: NOW }], `strict ${strict}`)
    assert.ok(!JSON.stringify(page).includes('tawallaha-w'), 'neither name is said')
    // The producer kept the batch; the corrected line brings the same one, once.
    index.from('tawallaha-wa', identity[0])
    assert.deepEqual((await sends(index, identity[1])).body.results, ['applied'])
    assert.deepEqual((await sends(index, identity[1])).body.results, ['duplicate'])
    assert.equal((await index.rows('users')).length, 1)
  }
})

test('the strict mode takes nothing while the reader declares no expected name, and pins nothing', async () => {
  const index = setup({ strict: true })
  index.from('wa', FINGERPRINT)
  assert.deepEqual(answer(await sends(index, FINGERPRINT)), [409, 'unset'])
  assert.deepEqual(await index.rows('users'), [])
  // Another name is pinned by nothing above: the one expected is taken once the reader declares it.
  index.restart({ strict: true, expected: 'other-wa' })
  index.from('other-wa', FINGERPRINT)
  assert.equal((await sends(index, FINGERPRINT)).status, 200)
})

test('a wrong expected name on a fed reader stops the import and removes nothing; put right, it goes on', async () => {
  const index = setup({ expected: 'wa' })
  index.from('wa')
  assert.equal((await sends(index)).status, 200)
  const held = await index.rows('users')
  index.restart({ expected: 'wa-typo' })
  assert.deepEqual(answer(await sends(index, undefined, 'b')), [409, 'misnamed'])
  assert.deepEqual(await index.rows('users'), held)
  index.restart({ expected: 'wa' })
  assert.equal((await sends(index, undefined, 'b')).status, 200)
})

test('an expected name that no door can have refuses everything, rather than being passed over', async () => {
  for (const expected of ['', 'Has Space']) {
    const index = setup({ expected })
    index.from('wa')
    assert.deepEqual(answer(await sends(index)), [409, 'misnamed'], JSON.stringify(expected))
  }
})

test('a name already pinned wrongly is not mended by declaring the right one: no new source is taken by itself', async () => {
  const index = setup()
  index.from('wa-typo')
  assert.equal((await sends(index)).status, 200)
  index.restart({ expected: 'wa' })
  assert.deepEqual(answer(await sends(index, undefined, 'b')), [409, 'misnamed'])
  index.from('wa')
  assert.deepEqual(answer(await sends(index, undefined, 'b')), [409, 'pinned'])
})

// TA-ADMIN-25: a source pinned wrongly before is told apart from a setting that is wrong now.

test('right settings that meet records of another name say so, and name the one that is held', async () => {
  const index = setup()
  index.from('wa-typo')
  assert.equal((await index.post({ events: [person('a'), request('a', 'a')] })).status, 200)
  const held = await everything(index)
  index.restart({ expected: 'wa' })
  index.from('wa')
  index.at(NOW + 1000)
  const refused = await index.post({ events: [person('b', T + 1)] })
  assert.deepEqual([refused.status, refused.body], [409, { refused: 'pinned' }])
  assert.deepEqual((await listed(index)).stopped, { reason: 'pinned', at: NOW + 1000, held: 'wa-typo' })
  assert.equal(await everything(index), held)
  // While the setting is still wrong it is the setting that is said, and no held name with it.
  index.from('wa-typo')
  await index.post({ events: [person('b', T + 1)] })
  assert.deepEqual((await listed(index)).stopped, { reason: 'misnamed', at: NOW + 1000 })
})

test('another producer under the same name is a pinned source only when the binding confirms it', async () => {
  const [first, second] = [FINGERPRINT, `sr_${'b'.repeat(24)}`]
  const index = setup({ expected: 'wa' })
  index.from('wa')
  assert.equal((await index.post({ events: [person('a')], source: first })).status, 200)
  const says = async (declared: string | undefined, source: string | undefined) => {
    index.from('wa', declared)
    return answer(await index.post({ events: [person('b', T + 1)], ...(source && { source }) }))
  }
  assert.deepEqual(await says(second, second), [409, 'pinned'])
  // No name differs, so none is given; and the producer's identity is not told.
  assert.deepEqual((await listed(index)).stopped, { reason: 'pinned', at: NOW })
  // Nothing of the settings vouches for these: it may as well be a line copied to another Worker.
  assert.deepEqual(await says(undefined, second), [409, 'other'])
  assert.deepEqual(await says(second, undefined), [409, 'other'])
  assert.deepEqual(await says(undefined, undefined), [409, 'other'])
})

test('a separate index takes nothing until the reader says whose it is to be', async () => {
  const index = setup({ separate: true })
  index.from('wa')
  assert.deepEqual(answer(await sends(index)), [409, 'unset'])
  index.restart({ separate: true, expected: 'wa' })
  assert.equal((await sends(index)).status, 200)
})

test('a separate index vouches for no whole: what was delivered to the first one is not in it', async () => {
  const index = setup({ separate: true, expected: 'wa' })
  index.from('wa')
  assert.equal((await index.post({ events: [person('a'), request('a', 'a'), ...promise(T)] })).status, 200)
  for (const resource of ['requests', 'users']) {
    const page = await listed(index, resource)
    assert.deepEqual([page.rows.length, page.partial, page.counts], [1, true, undefined], resource)
  }
})

test('which index is used is what the reader says, and a word not understood uses none', () => {
  assert.equal(indexNamed(undefined), 'summaries/v1')
  assert.equal(indexNamed('after-typo'), 'summaries/v1/after-typo')
  for (const chosen of ['', ' ', 'Two', 'a/b', '-x', 'x'.repeat(65), 7]) assert.equal(indexNamed(chosen as string), undefined, JSON.stringify(chosen))
})

test('the reader says which index its settings name: the first, one beside it, or none at all', () => {
  assert.deepEqual(indexInUse(undefined), { separate: false })
  assert.deepEqual(indexInUse('after-typo'), { separate: true, name: 'after-typo' })
  // A name that is not understood reaches no index, so there is none to speak of.
  for (const chosen of ['', 'After Typo', 'v1/../x']) assert.equal(indexInUse(chosen), undefined, chosen)
})

/** Before a deployment: no two Workers may send to the index under one name (source-precheck.mjs). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explain, precheck } from './source-rules.mjs'

const OLD = '66e01b0ec76d40bce69c033f00ef0f73'
const NEW = '15df3367034fd88059caf04758714436'
const door = (source, extra = {}) =>
  ({ binding: 'ADMIN_EVENTS', service: 'tawallaha-admin-read', entrypoint: 'AdminEvents', ...(source !== undefined && { props: { source } }), ...extra })
const worker = (where, name, account_id, ...services) => ({ where, config: { name, account_id, services } })
const codes = (files) => precheck(files).findings.map((f) => `${f.level} ${f.code}`)

test('two Workers under two names are clean, and the same Worker read from two branches is one', () => {
  const files = [
    worker('a:wrangler.jsonc', 'wa', NEW, door('wa-new')), worker('b:wrangler.jsonc', 'wa', NEW, door('wa-new')),
    worker('a:stage.jsonc', 'wa-stage', NEW, door('wa-stage')),
  ]
  assert.deepEqual([precheck(files).checked, precheck(files).findings], [2, []])
})

test('a door with no name is refused, and the correction says what to add', () => {
  for (const services of [door(undefined), door(''), { ...door('x'), props: {} }]) {
    const [finding, ...rest] = precheck([worker('a:wrangler.jsonc', 'tawallaha-wa', NEW, services)]).findings
    assert.deepEqual([finding.level, finding.code, rest], ['reject', 'missing', []])
    assert.match(explain(finding), /a:wrangler\.jsonc.*"props": \{ "source": "tawallaha-wa" \}/s)
  }
})

test('a name not in the agreed form is refused', () => {
  for (const source of ['Has Space', 7, 'a'.repeat(65), '-x'])
    assert.deepEqual(codes([worker('a:w', 'wa', NEW, door(source))]), ['reject invalid'], String(source))
})

test('one name for two Workers is refused, whether the copy changed the Worker or the account', () => {
  const original = worker('old:wrangler.jsonc', 'wa', OLD, door('wa'))
  for (const copy of [
    worker('new:wrangler.jsonc', 'wa', NEW, door('wa')),
    worker('new:stage.jsonc', 'wa-stage', OLD, door('wa')),
    // Another binding name is the same door into the index.
    worker('new:other.jsonc', 'other', NEW, door('wa', { binding: 'EVENTS' })),
  ]) {
    const [finding, ...rest] = precheck([original, copy]).findings
    assert.deepEqual([finding.level, finding.code, rest], ['reject', 'duplicate', []])
    const text = explain(finding)
    assert.ok(text.includes('old:wrangler.jsonc') && text.includes(copy.where), 'both places are named')
    assert.match(text, /لم تُستورد منه أحداث/)
    assert.ok(!text.includes(OLD) && !text.includes(NEW), 'accounts are not printed whole')
  }
})

test('an environment inside a file is a Worker of its own', () => {
  const file = worker('a:wrangler.jsonc', 'wa', NEW, door('wa'))
  file.config.env = { staging: { services: [door('wa')] } }
  assert.deepEqual(codes([file]), ['reject duplicate'])
  file.config.env.staging.services = [door('wa-staging')]
  assert.deepEqual([precheck([file]).checked, codes([file])], [2, []])
  // Environments do not inherit bindings: one with none sends nothing.
  file.config.env.staging = {}
  assert.deepEqual([precheck([file]).checked, codes([file])], [1, []])
})

test('a file that names no account cannot be told apart from a copy of it', () => {
  assert.deepEqual(codes([worker('a:w', 'wa', undefined, door('wa'))]), ['reject account_unknown'])
})

test('one Worker under two names in two files is said, though it mixes nothing', () => {
  const files = [worker('a:w', 'wa', NEW, door('one')), worker('b:w', 'wa', NEW, door('two'))]
  assert.deepEqual(codes(files), ['note two_names'])
})

test('a file that cannot be read is not passed over', () => {
  assert.deepEqual(codes([{ where: 'a:wrangler.toml' }]), ['reject unreadable'])
})

test('with no file that declares the door, nothing was checked', () => {
  assert.deepEqual(precheck([worker('a:w', 'wa', NEW)]), { checked: 0, findings: [] })
})

const A = `sr_${'a'.repeat(24)}`
const B = `sr_${'b'.repeat(24)}`
const declaring = (source, producer) => door(source, { props: { source, producer } })

test('a producer identity is optional, and one in the agreed form on each Worker is clean', () => {
  const files = [worker('a:w', 'wa', NEW, declaring('one', A)), worker('b:w', 'wa-stage', NEW, declaring('two', B)), worker('c:w', 'x', NEW, door('three'))]
  assert.deepEqual(precheck(files).findings, [])
})

test('a producer identity not in its form is refused, as the reader would refuse every event', () => {
  for (const producer of ['', 'sr_abc', `sr_${'z'.repeat(24)}`, 7, null]) {
    const [finding, ...rest] = precheck([worker('a:w', 'wa', NEW, declaring('one', producer))]).findings
    assert.deepEqual([finding.level, finding.code, rest], ['reject', 'producer_invalid', []], String(producer))
    assert.match(explain(finding), /props\.producer.*sr_/s)
  }
})

test('one producer identity declared on two Workers is a copied line, whatever their source names', () => {
  const original = worker('old:wrangler.jsonc', 'wa', OLD, declaring('wa-old', A))
  const copy = worker('new:wrangler.jsonc', 'wa', NEW, declaring('wa-new', A))
  const [finding, ...rest] = precheck([original, copy]).findings
  assert.deepEqual([finding.level, finding.code, rest], ['reject', 'producer_duplicate', []])
  const text = explain(finding)
  assert.ok(text.includes('old:wrangler.jsonc') && text.includes('new:wrangler.jsonc'), 'both places are named')
  assert.ok(!text.includes(A), 'the identity is not printed')
})

test('one Worker whose files declare different producers is said', () => {
  for (const other of [declaring('one', B), door('one')])
    assert.deepEqual(codes([worker('a:w', 'wa', NEW, declaring('one', A)), worker('b:w', 'wa', NEW, other)]), ['note two_producers'])
})

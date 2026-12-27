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

const SERVICE = 'tawallaha-admin-read'
/** A settings file of the reader: its own word for who feeds it is what a producer's line is held to. */
const reader = (where, vars) => ({ where, config: { name: SERVICE, main: 'server/directory-worker.ts', ...(vars && { vars }) } })
const sender = (source, name = 'tawallaha-wa') => worker('wa:wrangler.jsonc', name, NEW, door(source))
const named = (name, extra) => reader('r:wrangler.jsonc', { ADMIN_SOURCE_NAME: name, ...extra })

test('a name other than the one the reader declares is refused before anything is deployed', () => {
  const report = precheck([sender('tawallaha-w'), named('tawallaha-wa')])
  const [finding, ...rest] = report.findings
  assert.deepEqual([finding.level, finding.code, rest], ['reject', 'misnamed', []])
  assert.match(explain(finding), /wa:wrangler\.jsonc.*r:wrangler\.jsonc.*"props": \{ "source": "tawallaha-wa" \}/s)
  assert.deepEqual(precheck([sender('tawallaha-wa'), named('tawallaha-wa')]), { checked: 1, findings: [] })
})

test('the expected name may be stated to the check, apart from every settings file', () => {
  const report = precheck([sender('tawallaha-w')], { expect: 'tawallaha-wa' })
  assert.deepEqual(report.findings.map((f) => `${f.level} ${f.code}`), ['reject misnamed'])
  assert.deepEqual(precheck([sender('tawallaha-wa')], { expect: 'tawallaha-wa' }).findings, [])
})

test('with no expected name a typo cannot be seen, and the report says how many names were not compared', () => {
  assert.deepEqual(precheck([sender('tawallaha-w'), reader('r:w')]), { checked: 1, findings: [], uncompared: 1 })
})

test('strict, asked of the check or declared by the reader, refuses when no expected name is declared', () => {
  for (const [files, options] of [
    [[sender('tawallaha-wa'), reader('r:w')], { strict: true }],
    [[sender('tawallaha-wa'), reader('r:w', { ADMIN_SOURCE_CHECK: 'strict' })], {}],
    [[sender('tawallaha-wa'), reader('r:w', { ADMIN_SOURCE_CHECK: 'Strict ' })], {}],
  ]) {
    const [finding, ...rest] = precheck(files, options).findings
    assert.deepEqual([finding.level, finding.code, rest], ['reject', 'unset', []])
    assert.match(explain(finding), /ADMIN_SOURCE_NAME/)
  }
  assert.deepEqual(precheck([sender('tawallaha-wa'), reader('r:w', { ADMIN_SOURCE_CHECK: 'optional' })]).findings, [])
})

test('a strict reader needs the name in its own file: one stated to the check alone is not enforced by it', () => {
  const files = [sender('tawallaha-wa'), reader('r:w', { ADMIN_SOURCE_CHECK: 'strict' })]
  assert.deepEqual(precheck(files, { expect: 'tawallaha-wa' }).findings.map((f) => `${f.level} ${f.code}`), ['reject unset'])
})

test('two expected names for one reader, or one not in the agreed form, are refused', () => {
  const two = [sender('one'), named('one'), reader('s:w', { ADMIN_SOURCE_NAME: 'two' })]
  assert.ok(precheck(two).findings.some((f) => f.level === 'reject' && f.code === 'expected_conflict'))
  assert.ok(precheck([sender('one'), named('one')], { expect: 'two' }).findings.some((f) => f.code === 'expected_conflict'))
  for (const bad of ['', 'Has Space', 7])
    assert.deepEqual(precheck([sender('one'), named(bad)]).findings.map((f) => f.code), ['expected_invalid'], String(bad))
})

test('a reader file without the name, beside one with it, is said: deploying that one drops the check', () => {
  const report = precheck([sender('one'), named('one'), reader('partner:w')])
  assert.deepEqual(report.findings.map((f) => `${f.level} ${f.code}`), ['note expected_partial'])
  assert.match(explain(report.findings[0]), /partner:w/)
})

test('one index takes one source: a second Worker under its own name is held to the same expected one', () => {
  const report = precheck([sender('tawallaha-wa'), sender('tawallaha-wa-stage', 'tawallaha-wa-stage'), named('tawallaha-wa')])
  assert.deepEqual(report.findings.map((f) => [f.level, f.code, f.places.includes('wa:wrangler.jsonc')]), [['reject', 'misnamed', true]])
})

test('a name only stated to the check is said to be unenforced while the reader file does not carry it', () => {
  const report = precheck([sender('tawallaha-wa'), reader('r:w')], { expect: 'tawallaha-wa' })
  assert.deepEqual(report.findings.map((f) => `${f.level} ${f.code}`), ['note unenforced'])
  assert.match(explain(report.findings[0]), /ADMIN_SOURCE_NAME/)
})

// TA-ADMIN-25: the second index a reader may be told to use.

test('a separate index is clean with the expected name beside it, and refused without it', () => {
  assert.deepEqual(precheck([sender('tawallaha-wa'), named('tawallaha-wa', { ADMIN_INDEX_NAME: 'after-typo' })]).findings, [])
  const [finding, ...rest] = precheck([sender('tawallaha-wa'), reader('r:w', { ADMIN_INDEX_NAME: 'after-typo' })]).findings
  assert.deepEqual([finding.level, finding.code, rest], ['reject', 'unset', []])
  assert.match(explain(finding), /ADMIN_INDEX_NAME/)
})

test('an index name the reader would not understand is refused, as it would then use none', () => {
  for (const bad of ['', 'Has Space', 'a/b', 7]) {
    const report = precheck([sender('one'), named('one', { ADMIN_INDEX_NAME: bad })])
    assert.deepEqual(report.findings.map((f) => `${f.level} ${f.code}`), ['reject index_invalid'], String(bad))
    assert.match(explain(report.findings[0]), /ADMIN_INDEX_NAME/)
  }
})

test('reader files that would put the console on different indexes are said', () => {
  for (const other of [{}, { ADMIN_INDEX_NAME: 'b' }]) {
    const report = precheck([sender('one'), named('one', { ADMIN_INDEX_NAME: 'a' }), reader('other:w', { ADMIN_SOURCE_NAME: 'one', ...other })])
    assert.deepEqual(report.findings.map((f) => `${f.level} ${f.code}`), ['note index_differs'], JSON.stringify(other))
    assert.match(explain(report.findings[0]), /other:w/)
  }
})

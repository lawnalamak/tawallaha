// The scenario library stays well formed: ten distinct cases in every category, with their rules,
// and no id, title or conversation twice. The cases themselves run with server/quality/library/run.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load, loadVariants, parse, problems, variantProblems, vary } from './quality/library/load.js'

test('the scenario library is well formed and does not repeat itself', () => {
  const cases = load()
  assert.deepEqual(problems(cases), [])
  assert.ok(cases.length >= 50)
})
test('a repeated conversation, a missing rule and an unsaid value are reported', () => {
  const one = (title: string) => `= ${title}\nم ا | ب | ج | د\n> أبي سباك في تيماء\n+ ا\n- ب\n`
  const bad = `# T ت\n## A أ\n${one('أ')}${one('ب')}= ج\nم ا | ب | ج | د\n> أبي نجار\n+ ا\n@ x:تبوك\n`
  const found = problems(parse(bad, 'bad')).join('\n')
  assert.match(found, /says the same messages/)
  assert.match(found, /lacks a rule/)
  assert.match(found, /«تبوك» was never said/)
  assert.match(found, /holds 3 cases/)
})

test('dialect variants cover every dialect of their case and keep its rules', () => {
  const base = load()
  const found = loadVariants(base)
  assert.deepEqual(variantProblems(base, found), [])
  const one = found.find((c) => c.id === 'ELE-HOME-03~en')!
  const own = base.find((c) => c.id === 'ELE-HOME-03')!
  assert.deepEqual(one.turns[1].must, own.turns[1].must)
  assert.deepEqual(one.turns[1].keep, ['heater'])
  assert.equal(one.split, own.split)
})
test('a missing dialect, a copied wording and an unsaid value of a variant are reported', () => {
  const base = parse('# T ت\n## A أ\n= أ\nم ا | ب | ج | د\n> أبي سباك\n+ ا\n- ب\n', 'bad')
  const found = vary(base, '= T-A-01\neg أبي سباك\nen I need a plumber @ k:Tabuk\n', 'bad')
  const wrong = variantProblems(base, found).join('\n')
  assert.match(wrong, /says the same messages/)
  assert.match(wrong, /«Tabuk» was never said/)
  assert.match(wrong, /lacks the ur variant/)
  assert.throws(() => vary(base, '= T-A-01\nsa أبغى سباك\n', 'bad'), /already in/)
  assert.throws(() => vary(base, '= T-A-01\neg واحد ¦ اثنين\n', 'bad'), /messages/)
})

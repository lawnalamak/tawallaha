// The scenario library stays well formed: ten distinct cases in every category, with their rules,
// and no id, title or conversation twice. The cases themselves run with server/quality/library/run.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load, parse, problems } from './quality/library/load.js'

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

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadScenarios, varietyCounts } from './evaluate-whatsapp.js'

test('dialect intent breakdown separates missed calls and fallbacks from measured predictions', () => {
  const rows = varietyCounts()
  const cases = loadScenarios()
  for (const variety of ['egyptian', 'sudanese', 'jordanian', 'syrian', 'saudi']) {
    const scenario = cases.find((s) => s.category === 'dialect' && s.variety === variety)
    assert.ok(scenario)
    rows.add(scenario, 'engine', scenario.intent)
    rows.add(scenario, 'engine', 'different')
    rows.add(scenario, 'fallback', scenario.intent)
    rows.add(scenario, 'not_called')
    rows.add({ ...scenario, category: 'context' }, 'engine', scenario.intent)
    assert.deepEqual(rows.counts()[variety], { total: 4, measured: 2, correct: 1, fallback: 1 })
  }
})

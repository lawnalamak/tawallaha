import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluationConfig } from './intelligence/core/runtime.js'
import { whatsappIntelligence } from './wa/intelligence.js'

const env = { OPENAI_API_KEY: 'fixture', OPENAI_MODEL: 'test-model' }
test('OpenAI evaluation inherits Worker settings, never forwards to other providers', () => {
  assert.deepEqual(evaluationConfig(env), { vendor: 'openai', apiKey: 'fixture', model: 'test-model' })
  const other = evaluationConfig({ ...env, INTELLIGENCE_EVAL_VENDOR: 'anthropic' })
  assert.equal(other.apiKey, undefined)
  assert.equal(other.model, undefined)
  assert.throws(() => evaluationConfig({ ...env, INTELLIGENCE_EVAL_VENDOR: 'unknown' }))
  assert.throws(() => whatsappIntelligence({ ...env, OPENAI_API_KEY: '' }))
})
test('shared Worker binding powers the intelligence module without dispatching any actions', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls++
    assert.equal(url, 'https://api.openai.com/v1/responses')
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture')
    const body = JSON.parse(String(options.body))
    assert.equal(body.model, 'test-model')
    assert.equal(body.store, false)
    return Response.json({
      output: [
        {
          content: [
            {
              type: 'output_text',
              text: JSON.stringify({
                language: 'ar',
                dialect: 'egyptian',
                intent: 'request',
                goal: 'طلب صيانة',
                extracted: {},
                missing: ['city'],
                confidence: 0.92,
                taskOps: [],
                nextStep: 'ask',
                reply: 'في أي مدينة؟',
                actions: [],
                claims: [],
              }),
            },
          ],
        },
      ],
    })
  })
  const answer = await whatsappIntelligence(env)({
    userId: 'test',
    message: 'عايز حد يصلح التكييف',
    now: new Date().toISOString(),
  })
  assert.equal(answer.degraded, false)
  assert.equal(answer.reply, 'في أي مدينة؟')
  assert.equal(calls, 1)
})

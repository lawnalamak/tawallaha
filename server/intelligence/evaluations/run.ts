import { readFileSync } from 'node:fs'
import { anthropicProvider } from '../core/anthropic.js'
import { evaluationConfig } from '../core/runtime.js'
import { createEngine } from '../core/engine.js'
import { openaiProvider } from '../core/openai.js'
import type { EngineInput } from '../contracts/index.js'
import { evalContext, matchesExpected, NOW, taskChanges, touchedOther } from './shared.js'

const rows = (file: string) =>
  readFileSync(new URL(`../../evaluations/scenarios/${file}`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line, index) => {
      // The fifth field is extracted media text in media.txt, otherwise the expected task change.
      const [category = '', variety = '', intent = '', message = '', extra] = line.split('|')
      const media = file === 'media.txt'
      return {
        id: `${file}:${index + 1}`,
        category,
        variety,
        intent,
        message,
        expected: media ? undefined : extra,
        media: media
          ? { type: variety as 'audio' | 'image' | 'file', content: extra ?? '' }
          : undefined,
      }
    })

const { vendor, apiKey, model } = evaluationConfig(process.env)
const providerFor = vendor === 'openai' ? openaiProvider : anthropicProvider
const showText = process.env.EVAL_SHOW_TEXT === '1'

const scenarios = process.argv.includes('--heldout')
  ? rows('heldout.txt')
  : ['dev.txt', 'dev-extra.txt', 'context.txt', 'media.txt'].flatMap(rows)

if (!apiKey || !model) {
  console.log(
    `${scenarios.length} scenarios loaded. Model evaluation PENDING: no key/model available in this runtime.`,
  )
} else {
  const handle = createEngine({ provider: providerFor({ apiKey, model }), timeoutMs: 30_000 })
  const summary = {
    scenarios: scenarios.length,
    degraded: 0,
    intent: { correct: 0, measured: 0 },
    action: { correct: 0, measured: 0, unlabeled: 0, otherRequestChanged: 0 },
  }
  for (const s of scenarios) {
    const context = s.expected ? evalContext('eval') : undefined
    const input: EngineInput = {
      userId: 'eval',
      message: s.message,
      now: NOW,
      capabilities: ['search', 'contact_provider', 'schedule_reminder'],
      ...(context ? { tasks: context.tasks, history: context.history } : {}),
      ...(s.media ? { media: [s.media] } : {}),
    }
    const started = Date.now()
    const out = await handle(input)
    let intent: object | string = 'unmeasured'
    let action: object | string = context ? 'unmeasured' : 'unlabeled'
    if (out.degraded) summary.degraded++
    else {
      summary.intent.measured++
      summary.intent.correct += Number(out.intent === s.intent)
      intent = { expected: s.intent, got: out.intent, ok: out.intent === s.intent }
      if (context && s.expected) {
        const changes = taskChanges(context.tasks, out.tasks)
        const ok = matchesExpected(s.expected, changes)
        summary.action.measured++
        summary.action.correct += Number(ok)
        summary.action.otherRequestChanged += Number(touchedOther(s.expected, changes))
        action = { expected: s.expected, got: changes, ok }
      } else summary.action.unlabeled++
    }
    console.log(
      JSON.stringify({
        id: s.id,
        category: s.category,
        variety: s.variety,
        intent,
        action,
        violations: [...new Set(out.violations.map((v) => v.split(':')[0]))],
        ms: Date.now() - started,
        ...(showText ? { message: s.message, reply: out.reply } : {}),
      }),
    )
  }
  console.log(JSON.stringify(summary))
}

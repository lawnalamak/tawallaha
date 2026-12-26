import { readFileSync } from 'node:fs'
import { anthropicProvider } from '../core/anthropic.js'
import { createEngine } from '../core/engine.js'
import { openaiProvider } from '../core/openai.js'
import type { EngineInput, Task } from '../contracts/index.js'

const NOW = '2026-12-26T12:00:00Z'
const task = (id: string, goal: string): Task => ({
  id,
  userId: 'eval',
  goal,
  status: 'open',
  constraints: {},
  updatedAt: NOW,
})
const contextTasks = [task('t1', 'شقة للإيجار بالرياض'), task('t2', 'فني مكيف اليوم')]

const rows = (file: string) =>
  readFileSync(new URL(`../../evaluations/scenarios/${file}`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [category = '', variety = '', intent = '', message = '', op] = line.split('|')
      return { file, category, variety, intent, message, op }
    })

const providerFor =
  process.env['INTELLIGENCE_EVAL_VENDOR'] === 'openai' ? openaiProvider : anthropicProvider

const scenarios = process.argv.includes('--heldout')
  ? rows('heldout.txt')
  : [...rows('dev.txt'), ...rows('context.txt')]
const apiKey = process.env['INTELLIGENCE_EVAL_KEY']
const model = process.env['INTELLIGENCE_EVAL_MODEL']

if (!apiKey || !model) {
  console.log(
    `${scenarios.length} scenarios loaded. Model evaluation PENDING: set INTELLIGENCE_EVAL_KEY and INTELLIGENCE_EVAL_MODEL.`,
  )
} else {
  const handle = createEngine({ provider: providerFor({ apiKey, model }), timeoutMs: 30_000 })
  const totals = new Map<string, { pass: number; total: number }>()
  for (const s of scenarios) {
    const input: EngineInput = {
      userId: 'eval',
      message: s.message,
      now: NOW,
      capabilities: ['search', 'contact_provider', 'schedule_reminder'],
    }
    if (s.op) input.tasks = contextTasks
    const started = Date.now()
    const out = await handle(input)
    const changed = out.tasks.flatMap((t) => {
      const before = input.tasks?.find((b) => b.id === t.id)
      if (!before) return ['create']
      if (t.status === 'cancelled') return [`cancel:${t.id}`]
      return JSON.stringify(t.constraints) !== JSON.stringify(before.constraints)
        ? [`update:${t.id}`]
        : []
    })
    const ok =
      !out.degraded && out.intent === s.intent && (!s.op || (changed[0] ?? 'none') === s.op)
    const key = `${s.category}/${s.variety}`
    const row = totals.get(key) ?? { pass: 0, total: 0 }
    totals.set(key, { pass: row.pass + Number(ok), total: row.total + 1 })
    console.log(
      JSON.stringify({
        ok,
        key,
        message: s.message,
        expected: s.intent,
        got: out.intent,
        dialect: out.dialect,
        language: out.language,
        ms: Date.now() - started,
        reply: out.reply,
        violations: out.violations,
      }),
    )
  }
  console.table(Object.fromEntries(totals))
}

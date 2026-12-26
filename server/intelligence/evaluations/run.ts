import { readFileSync } from 'node:fs'
import { anthropicProvider } from '../core/anthropic.js'
import { evaluationConfig } from '../core/runtime.js'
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
      // The fifth field is extracted media text in media.txt, otherwise the expected task change.
      const [category = '', variety = '', intent = '', message = '', extra] = line.split('|')
      const media = file === 'media.txt'
      return {
        category,
        variety,
        intent,
        message,
        op: media ? undefined : extra,
        media: media
          ? { type: variety as 'audio' | 'image' | 'file', content: extra ?? '' }
          : undefined,
      }
    })

const { vendor, apiKey, model } = evaluationConfig(process.env)
const providerFor = vendor === 'openai' ? openaiProvider : anthropicProvider

const scenarios = process.argv.includes('--heldout')
  ? rows('heldout.txt')
  : ['dev.txt', 'dev-extra.txt', 'context.txt', 'media.txt'].flatMap(rows)

if (!apiKey || !model) {
  console.log(
    `${scenarios.length} scenarios loaded. Model evaluation PENDING: no key/model available in this runtime.`,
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
    if (s.media) input.media = [s.media]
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

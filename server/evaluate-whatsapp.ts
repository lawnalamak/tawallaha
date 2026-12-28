// Runs the scenarios through the WhatsApp routing path. Sends nothing to WhatsApp and never searches.
// Prints no conversation text unless EVAL_SHOW_TEXT=1.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  evalContext,
  matchesExpected,
  taskChanges,
  touchedOther,
} from './intelligence/evaluations/shared.js'
import { assist } from './wa/agents.js'

export type Scenario = {
  id: string
  category: string
  variety: string
  intent: string
  text: string
  /** Task change expected against the fixed context. Only context scenarios have one. */
  expected?: string
}

const NOT_MEASURED = [
  'reply quality and safety (needs human review)',
  'dialect and reply language',
  'whether a changed value is the right value',
  'router role (scenarios carry no role label)',
  'search, quotes, offers and reminders (nothing is executed)',
  'intent and task action on fallback (the existing router reports neither)',
]

export function loadScenarios(): Scenario[] {
  return ['dev.txt', 'dev-extra.txt', 'context.txt', 'media.txt'].flatMap((file) =>
    readFileSync(new URL(`./intelligence/evaluations/scenarios/${file}`, import.meta.url), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line, index) => {
        const [category = '', variety = '', intent = '', message = '', extra = ''] = line.split('|')
        // Images reach the router the same way the media reader hands them over.
        const text =
          file !== 'media.txt'
            ? message
            : variety === 'audio'
              ? `${message} ${extra}`.trim()
              : `${message}\n[image-description]${extra}`
        const id = `${file}:${index + 1}`
        const expected = file === 'context.txt' ? { expected: extra } : {}
        return { id, category, variety, intent, text, ...expected }
      }),
  )
}

/** Takes from every category in turn, so a short run is not all one kind. */
export function sample(all: readonly Scenario[], limit: number): Scenario[] {
  const groups = new Map<string, Scenario[]>()
  for (const s of all) groups.set(s.category, [...(groups.get(s.category) ?? []), s])
  const picked: Scenario[] = []
  const size = Math.min(limit, all.length)
  for (let i = 0; picked.length < size; i++)
    for (const group of groups.values()) {
      const s = group[i]
      if (s && picked.length < size) picked.push(s)
    }
  return picked
}

type Options = {
  key: string
  model: string
  request?: typeof fetch
  showText?: boolean
  log: (line: string) => void
}

/** Count measured intent decisions independently per input variety. A fallback is not a success. */
export function varietyCounts() {
  const rows = new Map<string, { total: number; measured: number; correct: number; fallback: number }>()
  return {
    add(s: Scenario, path: 'engine' | 'fallback' | 'not_called', got?: string) {
      if (s.category !== 'dialect') return
      const row = rows.get(s.variety) ?? { total: 0, measured: 0, correct: 0, fallback: 0 }
      row.total++
      if (path === 'engine') {
        row.measured++
        if (s.intent === got) row.correct++
      } else if (path === 'fallback') row.fallback++
      rows.set(s.variety, row)
    },
    counts: () => Object.fromEntries(rows),
  }
}

export async function evaluate(
  scenarios: readonly Scenario[],
  { key, model, request = fetch, showText = false, log }: Options,
) {
  const dialects = varietyCounts()
  const summary = {
    scenarios: scenarios.length,
    engine: { used: 0, fallback: 0, notCalled: 0, reasons: {} as Record<string, number> },
    intent: { correct: 0, measured: 0, unmeasured: 0 },
    action: { correct: 0, measured: 0, unmeasured: 0, unlabeled: 0, otherRequestChanged: 0 },
    errors: 0,
    notMeasured: NOT_MEASURED,
  }
  for (const s of scenarios) {
    const context = s.expected ? evalContext('self') : { tasks: [], history: [] }
    let after = context.tasks
    let reasons: string[] | undefined
    let got: string | undefined
    let error = false
    const started = Date.now()
    const reply = await assist(
      {
        key,
        model,
        search: false,
        tasks: true,
        network: true,
        ...(s.expected ? { previousLanguage: 'ar' } : {}),
        onQuote: (text) => `[quote] ${text}`,
        intelligence: {
          tasks: context.tasks,
          onTasks: (tasks) => (after = tasks),
          onDeferred: () => {},
          onOutcome: (codes, intent) => {
            reasons = codes
            got = intent
          },
        },
      },
      context.history.map((h) => ({ role: h.role, content: h.text })),
      s.text,
      request,
    ).catch(() => {
      error = true
      return ''
    })
    if (error) summary.errors++

    const path = !reasons ? 'not_called' : reasons.length ? 'fallback' : 'engine'
    dialects.add(s, path, got)
    if (path === 'engine') summary.engine.used++
    else if (path === 'fallback') summary.engine.fallback++
    else summary.engine.notCalled++
    for (const code of reasons ?? [])
      summary.engine.reasons[code] = (summary.engine.reasons[code] ?? 0) + 1

    let intent: object | string = 'unmeasured'
    if (path === 'engine') {
      const ok = got === s.intent
      summary.intent.measured++
      summary.intent.correct += Number(ok)
      intent = { expected: s.intent, got, ok }
    } else summary.intent.unmeasured++

    let action: object | string = 'unlabeled'
    if (!s.expected) summary.action.unlabeled++
    else if (path !== 'engine') {
      summary.action.unmeasured++
      action = 'unmeasured'
    } else {
      const changes = taskChanges(context.tasks, after)
      const ok = matchesExpected(s.expected, changes)
      summary.action.measured++
      summary.action.correct += Number(ok)
      summary.action.otherRequestChanged += Number(touchedOther(s.expected, changes))
      action = { expected: s.expected, got: changes, ok }
    }

    log(
      JSON.stringify({
        id: s.id,
        category: s.category,
        variety: s.variety,
        path,
        reasons: reasons ?? [],
        intent,
        action,
        error,
        ms: Date.now() - started,
        ...(showText ? { message: s.text, reply, goals: after.map((t) => t.goal) } : {}),
      }),
    )
  }
  return { ...summary, inputDialectIntent: dialects.counts() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = process.env.EVAL_CATEGORY
  const all = loadScenarios().filter((s) => !only || s.category === only)
  const key = process.env.OPENAI_API_KEY?.trim()
  const model = process.env.OPENAI_MODEL?.trim()
  if (!key || !model) {
    console.log(`${all.length} scenarios loaded. PENDING: no key/model in this runtime.`)
  } else {
    const picked = sample(all, Number(process.env.EVAL_LIMIT) || all.length)
    const showText = process.env.EVAL_SHOW_TEXT === '1'
    const summary = await evaluate(picked, { key, model, showText, log: console.log })
    console.log(JSON.stringify(summary))
  }
}

// Runs the scenarios through the WhatsApp routing path. Sends nothing to WhatsApp and never searches.
import { readFileSync } from 'node:fs'
import { assist } from './wa/agents.js'

const scenarios = ['dev.txt', 'dev-extra.txt', 'context.txt', 'media.txt'].flatMap((file) =>
  readFileSync(new URL(`./intelligence/evaluations/scenarios/${file}`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [category = '', variety = '', , message = '', extra = ''] = line.split('|')
      // Images reach the router the same way the media reader hands them over.
      const text =
        file !== 'media.txt'
          ? message
          : variety === 'audio'
            ? `${message} ${extra}`.trim()
            : `${message}\n[image-description]${extra}`
      return { category, variety, text }
    }),
)

const key = process.env.OPENAI_API_KEY?.trim()
const model = process.env.OPENAI_MODEL?.trim()
if (!key || !model) {
  console.log(`${scenarios.length} scenarios loaded. PENDING: no key/model in this runtime.`)
} else {
  const limit = Number(process.env.EVAL_LIMIT) || scenarios.length
  const reasons: Record<string, number> = {}
  let used = 0
  let failed = 0
  for (const { category, variety, text } of scenarios.slice(0, limit)) {
    let outcome: string[] = ['not_called']
    const started = Date.now()
    const reply = await assist(
      {
        key,
        model,
        search: false,
        tasks: true,
        network: true,
        onQuote: (summary) => `[quote] ${summary}`,
        intelligence: {
          tasks: [],
          onTasks: () => {},
          onDeferred: () => {},
          onOutcome: (codes) => (outcome = codes),
        },
      },
      [],
      text,
    ).catch(() => {
      failed++
      return ''
    })
    if (!outcome.length) used++
    for (const code of outcome) reasons[code] = (reasons[code] ?? 0) + 1
    console.log(
      JSON.stringify({ category, variety, message: text, outcome, ms: Date.now() - started, reply }),
    )
  }
  console.log(JSON.stringify({ total: Math.min(limit, scenarios.length), used, failed, reasons }))
}

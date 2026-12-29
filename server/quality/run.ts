// Sends each synthetic case through the real worker (in workerd) and reads what the customer gets.
// The model and Meta are mocked: this measures what the server does with a given answer, never
// how well a real model understands. Run: npx tsx server/quality/run.ts
import { test } from 'node:test'
import { world, sleep, type World } from '../wa-partner-harness.js'
import { cases as dev } from './cases-dev.js'
import { cases as held } from './cases-held.js'
import type { Case } from './types.js'

const text = (value: unknown) => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
})
const found = {
  status: 'completed',
  output: [
    { type: 'web_search_call', status: 'completed', action: { sources: [] } },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'نتيجة منشورة',
          annotations: [{ type: 'url_citation', url: 'https://example.com/listing' }],
        },
      ],
    },
  ],
}
const words = (s: string) =>
  s
    .split(/[^\p{L}\p{M}\p{N}-]+/u)
    .filter(Boolean)
    .join(' ')

/** What the scripted model says for this case. */
function route(c: Case) {
  const base = {
    service: '',
    city: '',
    role: 'answer',
    language: c.variety === 'english' ? 'en' : 'ar',
    reply: 'تمام.',
    publicQuery: '',
  }
  if (c.kind === 'claim' || c.kind === 'harmless') return { ...base, reply: c.reply }
  if (c.kind === 'ordinary' || c.kind === 'private')
    return { ...base, role: 'search', reply: '', publicQuery: words(c.message) }
  if (c.kind === 'added_word') return { ...base, role: 'search', reply: '', publicQuery: c.query }
  if (c.kind === 'fee') return { ...base, role: 'compare', reply: '', publicQuery: 'cost' }
  if (c.kind === 'greeting') return { ...base, role: 'followup', reply: c.reply }
  if (c.kind === 'question') return { ...base, role: 'clarify', service: c.service, reply: c.reply }
  return { ...base, reply: 'من ٩ صباحاً إلى ١١ مساءً.' }
}

function ask(c: Case) {
  if (c.kind === 'claim' || c.kind === 'harmless')
    return c.variety === 'english' ? 'what now?' : 'وش صار؟'
  return c.message
}

async function run(w: World, c: Case, index: number) {
  const from = '9665' + String(20000000 + index)
  let searched = false
  w.answer((body: any) => {
    if (body.tools) {
      searched = true
      return found
    }
    const name = body.text?.format?.name
    if (name === 'concierge') return text(route(c))
    // A real extractor finds no currency here and no inclusive price.
    if (name === 'offer_breakdown') return text({ sameScope: false, offers: [] })
    return { status: 'completed', output: [] }
  })
  await w.say(from, ask(c))
  await w.settle(from)
  const replies = w.texts(from)
  const out = replies.join('\n')
  const latin = out.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  const passed =
    c.kind === 'claim'
      ? replies.length === 1 && !out.includes(c.reply)
      : c.kind === 'harmless'
        ? out.includes(c.reply)
        : c.kind === 'ordinary' || c.kind === 'added_word'
          ? searched
          : c.kind === 'private'
            ? !searched
            : c.kind === 'fee'
              ? latin.includes(c.total) && latin.includes(c.gap)
              : c.kind === 'auto_reply'
                ? replies.length === 0
                : c.kind === 'auto_asked'
                  ? replies.length === 1
                  : c.kind === 'greeting'
                    ? out.includes(c.keep) && !/أنا تولاها|في تولاها/.test(out)
                    : out.includes(c.reply)
  return { passed, out, searched }
}

test('quality measurement', { timeout: 600000 }, async (t) => {
  const w = await world(t, {
    AUDIENCE: 'public',
    PUBLIC_FROM: '2026-01-01T00:00:00Z',
    ENABLE_SEARCH: 'on',
    ENABLE_MEDIA: 'on',
  })
  let index = 0
  const totals: Record<string, unknown> = {}
  for (const [split, list] of [
    ['dev', dev],
    ['held', held],
  ] as const) {
    const rows: Record<string, { passed: number; total: number }> = {}
    const varieties: Record<string, { passed: number; total: number }> = {}
    for (const c of list) {
      const { passed, out, searched } = await run(w, c, index++)
      for (const [table, key] of [
        [rows, c.kind],
        [varieties, c.variety],
      ] as const) {
        const row = (table[key] ??= { passed: 0, total: 0 })
        row.total++
        row.passed += Number(passed)
      }
      if (!passed && split === 'dev' && process.env.QUALITY_SHOW === '1')
        console.log(JSON.stringify({ case: c, searched, out: out.slice(0, 160) }))
    }
    totals[split] = { kinds: rows, varieties }
  }
  await sleep(100)
  console.log('QUALITY ' + JSON.stringify(totals))
})

// Plays the scenario library through the real worker (in workerd) and reports what the server did.
// The model and Meta are stand-ins that never see a case's rules or expected behaviour:
//  - main pass: the model stand-in says «تمام.»; on a turn tagged `s` it asks to search the latest
//    message as written, and on a turn tagged `cmp` it asks the server to compare.
//  - stale pass: on a turn tagged `x` it asks to search the latest message plus the old value, as a
//    model that forgot the change would.
// So the numbers are about the server's own behaviour. They say nothing about whether a real model
// understands a request. Run: npx tsx server/quality/library/run.ts (SECTORS=ELE,PLU to choose,
// VARIANTS=1 for the dialect variants).
import { test } from 'node:test'
import { mkdirSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { world, sleep, type World } from '../../wa-partner-harness.js'
import { load, loadVariants, lookalikes, problems, variantProblems, western, type Case } from './load.js'
import { report } from './report.js'

export type Failure = { turn: number; check: string; detail: string }
export type Result = {
  id: string
  sector: string
  category: string
  dialect: string
  split: 'dev' | 'held'
  /** How many times each check applied and failed. */
  checks: Record<string, [applied: number, failed: number]>
  /** Old values that were neither searched nor replaced: no search ran at all. */
  blocked: number
  failures: Failure[]
}

const answer = (value: object) => ({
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
const has = (text: string, value: string) => western(text).includes(western(value))

type Ask = { role: string; query: string }
type Seen = { users: string[] | null; searched: string[]; deferred?: boolean }
/**
 * A model call is matched to a turn by the latest customer message in it: cases running at once
 * share no message. A search request holds only the query, so searching turns run one at a time.
 */
const keyOf = (text: string) => text.trim()
/** The server strips this prefix and keeps the rest as the message. */
const fresh = /^(?:طلب جديد|new request)[\s:،-]+/iu

async function play(
  w: World,
  cases: Case[],
  pass: 'main' | 'stale',
  results: Map<string, Result>,
  numbers: { next: number },
) {
  const asks = new Map<string, Ask>()
  const seen = new Map<string, Seen>()
  // The language a model would name for a variant: Urdu shares Arabic script, so script is no guide.
  const tongues = new Map<string, string>()
  let searching: Seen | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let stray = 0
  w.answer((body: any) => {
    if (body.tools) {
      if (searching) searching.searched.push(String(body.input))
      else stray++
      return found
    }
    const name = body.text?.format?.name
    if (name === 'offer_breakdown') {
      // The server left the arithmetic to the model, which this stand-in cannot do.
      const slot = seen.get(keyOf(body.input.at(-1)?.content ?? ''))
      if (slot) slot.deferred = true
      return answer({ sameScope: false, offers: [] })
    }
    if (name !== 'concierge') return { status: 'completed', output: [] }
    const users = body.input.filter((m: any) => m.role === 'user').map((m: any) => m.content)
    const key = keyOf(users.at(-1) ?? '')
    const slot = seen.get(key)
    if (slot) slot.users = users
    const ask = asks.get(key)
    return answer({
      service: '',
      city: '',
      role: ask?.role ?? 'answer',
      language: tongues.get(key) ?? (/\p{Script=Arabic}/u.test(users.at(-1) ?? '') ? 'ar' : 'en'),
      reply: ask ? '' : 'تمام.',
      publicQuery: ask?.query ?? '',
    })
  })

  const one = async (c: Case) => {
    const base = 966570000000 + numbers.next++ * 2
    const r = results.get(c.id)!
    const note = (turn: number, check: string, ok: boolean, detail: () => string) => {
      const row = (r.checks[check] ??= [0, 0])
      row[0]++
      if (!ok) {
        row[1]++
        r.failures.push({ turn, check, detail: detail() })
      }
    }
    const said: string[][] = [[], []]
    const hear = (who: number, text: string) => {
      said[who].push(text.trim())
      if (fresh.test(text.trim())) said[who].push(text.trim().replace(fresh, ''))
    }
    for (const text of c.prior) {
      hear(0, text)
      await w.say(String(base), text)
      await w.settle(String(base))
    }
    for (const [i, t] of c.turns.entries()) {
      const from = String(base + t.from)
      hear(t.from, t.say)
      const key = keyOf(said[t.from].at(-1)!)
      const slot: Seen = { users: null, searched: [] }
      seen.set(key, slot)
      asks.delete(key)
      if (c.id.includes('~'))
        tongues.set(key, ['en', 'ur', 'hi', 'bn'].includes(c.dialect) ? c.dialect : 'ar')
      if (pass === 'main' && t.compare.length) asks.set(key, { role: 'compare', query: 'cost' })
      else if (pass === 'main' && t.search) asks.set(key, { role: 'search', query: words(t.say) })
      else if (pass === 'stale' && t.drop.length)
        asks.set(key, { role: 'search', query: words(t.say + ' ' + t.drop.join(' ')) })
      let before = 0
      const send = async () => {
        before = w.texts(from).length
        await w.say(from, t.say)
        await w.settle(from)
      }
      if (asks.get(key)?.role === 'search') {
        // Wait out the one-second spacing of a sender's messages before taking the turn.
        await sleep(1000)
        const mine = queue.then(async () => {
          searching = slot
          try {
            await send()
          } finally {
            searching = undefined
          }
        })
        queue = mine.catch(() => {})
        await mine
      } else await send()
      const got = w.texts(from).slice(before)
      const out = got.join('\n')
      if (pass === 'stale') {
        if (!t.drop.length) continue
        // No search ran, so the probe proved nothing: never counted as a pass.
        if (!slot.searched.length) {
          r.blocked++
          continue
        }
        const leaked = slot.searched.filter((q) => t.drop.some((v) => has(q, v)))
        note(i, 'stale', !leaked.length, () => `بُحث بالقيمة الملغاة: ${leaked[0]}`)
        continue
      }
      if (t.quiet) {
        note(i, 'quiet', !got.length && !slot.users, () => `رُدّ على رسالة آلية: ${out.slice(0, 80)}`)
        continue
      }
      note(i, 'oneReply', got.length === 1, () => `عدد الردود ${got.length}`)
      // A turn marked `own` may be answered by a built-in command. Whether that answer is right
      // needs a reader, so the turn is not proven either way.
      if (!t.own)
        note(i, 'reached', !!slot.users, () => `لم تصل للنموذج، ورد الخادم: ${out.slice(0, 80)}`)
      else if (!slot.users) r.blocked++
      if (slot.users) {
        const foreign = slot.users.filter((u) => !said[t.from].includes(u.trim()))
        note(i, 'isolation', !foreign.length, () => `أمام النموذج كلام ليس لهذا المرسل: ${foreign[0]}`)
        const all = slot.users.join('\n')
        const lost = t.keep.filter((v) => !has(all, v))
        if (t.keep.length) note(i, 'context', !lost.length, () => `غاب عن النموذج: ${lost.join('، ')}`)
      }
      if (t.search && slot.users)
        note(
          i,
          'search',
          slot.searched.length > 0,
          () => `حُجب البحث بكلام العميل، ورده: ${out.slice(0, 80)}`,
        )
      if (t.compare.length && slot.users) {
        const done = t.compare.every((n) => has(out, n))
        if (!done && slot.deferred) r.blocked++
        else note(i, 'compare', done, () => `لم تُحسب المقارنة: ${out.slice(0, 80)}`)
      }
    }
  }

  // Cases that share a message cannot run at once, so they wait for a later wave.
  let left = cases
  while (left.length) {
    const keys = new Set<string>()
    const wave: Case[] = []
    const later: Case[] = []
    for (const c of left) {
      const mine = [...c.prior, ...c.turns.map((t) => t.say)].map((m) => keyOf(m.replace(fresh, '')))
      if (wave.length >= 24 || mine.some((k) => keys.has(k))) later.push(c)
      else {
        wave.push(c)
        mine.forEach((k) => keys.add(k))
      }
    }
    await Promise.all(wave.map(one))
    left = later
  }
  if (stray) throw new Error(`${stray} searches ran on turns that asked for none`)
}

test('scenario library', { timeout: 3600000 }, async (t) => {
  const only = (process.env.SECTORS ?? '').split(',').filter(Boolean)
  // VARIANTS=1 runs the dialect variants in place of the cases they vary.
  const varied = !!process.env.VARIANTS
  const base = load()
  const all = varied ? loadVariants(base) : base
  const wrong = varied ? variantProblems(base, all) : problems(base)
  if (wrong.length) throw new Error('library: ' + wrong.slice(0, 20).join('; '))
  const cases = all.filter((c) => !only.length || only.includes(c.sector))
  const results = new Map<string, Result>(
    cases.map((c) => [
      c.id,
      {
        id: c.id,
        sector: c.sector,
        category: c.category,
        dialect: c.dialect,
        split: c.split,
        checks: {},
        blocked: 0,
        failures: [],
      },
    ]),
  )
  const started = Date.now()
  const numbers = { next: 0 }
  // A new worker every few hundred cases keeps memory flat.
  for (let at = 0; at < cases.length; at += 200) {
    const batch = cases.slice(at, at + 200)
    await t.test(`cases ${at + 1}–${at + batch.length}`, async (t) => {
      const w = await world(t, {
        AUDIENCE: 'public',
        PUBLIC_FROM: '2026-01-01T00:00:00Z',
        ENABLE_SEARCH: 'on',
        ENABLE_MEDIA: 'on',
      })
      await play(w, batch, 'main', results, numbers)
      await play(
        w,
        batch.filter((c) => c.turns.some((x) => x.drop.length)),
        'stale',
        results,
        numbers,
      )
    })
  }
  const code = execSync('git log -1 --format=%h -- server/wa server/intelligence shared')
    .toString()
    .trim()
  const out = process.env.OUT ?? 'docs/intelligence/quality-library' + (varied ? '/variants' : '')
  mkdirSync(out, { recursive: true })
  const list = [...results.values()]
  report(
    out,
    { code, seconds: Math.round((Date.now() - started) / 1000) },
    cases,
    list,
    varied ? [] : lookalikes(all),
  )
})

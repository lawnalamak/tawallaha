// Mocked model only: these prove the plumbing and the scoring, never what a real model answers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluate, loadScenarios, sample, type Scenario } from './evaluate-whatsapp.js'
import { evalContext, matchesExpected } from './intelligence/evaluations/shared.js'
import type { Task, TaskOp } from './intelligence/contracts/index.js'
import { assist } from './wa/agents.js'

const reply = (value: unknown) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  })
const route = (over: Record<string, string> = {}) => ({
  role: 'followup',
  language: 'ar',
  reply: 'تمام، وضحت.',
  publicQuery: '',
  service: '',
  city: '',
  ...over,
})
const understood = (taskOps: TaskOp[], intent = 'modify', r = route()) =>
  reply({
    language: 'ar',
    dialect: null,
    intent,
    goal: 'متابعة',
    extracted: {},
    missing: [],
    confidence: 0.9,
    taskOps,
    nextStep: 'reply',
    reply: r.reply,
    actions: [],
    claims: [],
    route: r,
  })

type Seen = { message: string; tasks: Task[]; history: { text: string }[] }
const data = (options?: RequestInit) => {
  const { input } = JSON.parse(String(options?.body)) as { input: unknown }
  return typeof input === 'string' ? (JSON.parse(input.split('\n')[1]) as Seen) : undefined
}

async function turn(text: string, answer: Response) {
  const { tasks, history } = evalContext('self')
  let after = tasks
  await assist(
    {
      key: 'fixture',
      model: 'test',
      search: false,
      tasks: true,
      network: true,
      intelligence: { tasks, onTasks: (next) => (after = next), onDeferred: () => {} },
    },
    history.map((h) => ({ role: h.role, content: h.text })),
    text,
    (async () => answer) as typeof fetch,
  )
  return { before: tasks, after }
}

test('modifying one request leaves the other exactly as it was', async () => {
  const { before, after } = await turn(
    'خل ميزانية الإيجار ٤٠ ألف',
    understood([{ op: 'update', taskId: 't1', constraints: { budget: '40000' } }]),
  )
  assert.deepEqual(after.find((t) => t.id === 't1')?.constraints, {
    city: 'الرياض',
    budget: '40000',
  })
  assert.deepEqual(
    after.find((t) => t.id === 't2'),
    before[1],
  )
})

test('cancelling one request removes it and leaves the other exactly as it was', async () => {
  const { before, after } = await turn(
    'خلاص كنسل الإيجار',
    understood([{ op: 'cancel', taskId: 't1' }], 'cancel'),
  )
  assert.deepEqual(after, [before[1]])
})

test('a change is kept when the application answers with its own listing reply', async () => {
  const { after } = await turn(
    'الشقة خلها شمال الرياض',
    understood(
      [{ op: 'update', taskId: 't1', constraints: { area: 'شمال' } }],
      'modify',
      route({ role: 'search' }),
    ),
  )
  assert.equal(after.find((t) => t.id === 't1')?.constraints.area, 'شمال')
})

test('an action is correct only when the other request is untouched', () => {
  assert.equal(matchesExpected('update:t1', ['update:t1']), true)
  assert.equal(matchesExpected('update:t1', ['update:t1', 'update:t2']), false)
  assert.equal(matchesExpected('cancel:t2', ['cancel:t1', 'cancel:t2']), false)
  assert.equal(matchesExpected('create', ['create', 'create']), true)
  assert.equal(matchesExpected('create', ['create', 'cancel:t1']), false)
  assert.equal(matchesExpected('none', []), true)
  assert.equal(matchesExpected('none', ['update:t1']), false)
})

const scenario = (text: string, intent: string, expected?: string): Scenario => ({
  id: 'fixture:' + text.length,
  category: 'conversation',
  variety: 'saudi',
  intent,
  text,
  ...(expected ? { expected } : {}),
})
const cases = [
  scenario('عدل الأول فقط', 'modify', 'update:t1'),
  scenario('الغ الأول لو سمحت', 'cancel', 'cancel:t1'),
  // The model changes both: refused, so neither moves and the action is not counted as correct.
  scenario('عدل الأول وبس يا غالي', 'modify', 'update:t1'),
  // Both are named, so the change to the second one goes through and is measured against the label.
  scenario('عدل الأول والثاني يا غالي', 'modify', 'update:t1'),
  scenario('هذي ترجع للمسار السابق', 'modify', 'update:t2'),
  scenario('رتب لي يومي', 'request'),
]
const change = (taskId: string): TaskOp => ({ op: 'update', taskId, constraints: { note: 'x' } })
function mock(seen: Seen[] = []) {
  return (async (_url: unknown, options?: RequestInit) => {
    const input = data(options)
    // A string input is the module; an array is the existing router after a fallback.
    if (!input) return reply(route({ reply: 'رد المسار السابق' }))
    seen.push(input)
    if (input.message === cases[0].text) return understood([change('t1')])
    if (input.message === cases[1].text) return understood([{ op: 'cancel', taskId: 't1' }], 'cancel')
    if (input.message === cases[2].text || input.message === cases[3].text)
      return understood([change('t1'), change('t2')])
    if (input.message === cases[4].text) return new Response('no', { status: 500 })
    return understood([], 'question')
  }) as typeof fetch
}

test('engine use, fallback, intent and action are counted separately', async () => {
  const seen: Seen[] = []
  const lines: string[] = []
  const summary = await evaluate(cases, {
    key: 'fixture',
    model: 'test',
    request: mock(seen),
    log: (line) => lines.push(line),
  })
  assert.deepEqual(summary.engine, {
    used: 5,
    fallback: 1,
    notCalled: 0,
    reasons: { provider_error: 1 },
  })
  assert.deepEqual(summary.intent, { correct: 4, measured: 5, unmeasured: 1 })
  assert.deepEqual(summary.action, {
    correct: 2,
    measured: 4,
    unmeasured: 1,
    unlabeled: 1,
    otherRequestChanged: 1,
  })
  assert.equal(summary.errors, 0)
  assert.ok(summary.notMeasured.length)
  // Context scenarios carry the two earlier requests and the turns that created them.
  assert.deepEqual(
    seen[0].tasks.map((t) => t.id),
    ['t1', 't2'],
  )
  assert.equal(seen[0].history.length, 4)
  assert.deepEqual(seen.at(-1)?.tasks, [])
  assert.deepEqual(seen.at(-1)?.history, [])
})

test('the report holds no conversation text unless asked for', async () => {
  const run = async (showText: boolean) => {
    const lines: string[] = []
    const summary = await evaluate(cases, {
      key: 'fixture',
      model: 'test',
      request: mock(),
      showText,
      log: (line) => lines.push(line),
    })
    return lines.join('\n') + JSON.stringify(summary)
  }
  const quiet = await run(false)
  assert.doesNotMatch(quiet, /\p{Script=Arabic}/u)
  assert.match(quiet, /"id":"fixture:/)
  assert.match(await run(true), /عدل الأول فقط/)
})

test('context scenarios are labelled, and a short run still reaches them', () => {
  const all = loadScenarios()
  const context = all.filter((s) => s.expected)
  assert.ok(context.length >= 50)
  for (const s of context) assert.match(s.expected!, /^(create|none|(update|cancel):t[12])$/)
  assert.ok(sample(all, 30).some((s) => s.expected))
  assert.equal(sample(all, 30).length, 30)
})

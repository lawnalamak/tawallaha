import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assist } from './wa/agents.js'
import type { Task } from './intelligence/contracts/index.js'

type Body = { instructions: string; input: unknown; text: { format: { name: string } } }
const reply = (value: unknown) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  })
const route = (over: Record<string, string> = {}) => ({
  role: 'answer',
  language: 'ar',
  reply: 'أبشر، هذي الخطة.',
  publicQuery: '',
  ...over,
})
const understanding = (r = route(), over: Record<string, unknown> = {}) => ({
  language: 'ar',
  dialect: 'najdi',
  intent: 'request',
  goal: 'طلب',
  extracted: {},
  missing: [],
  confidence: 0.9,
  taskOps: [],
  nextStep: 'reply',
  reply: r.reply || 'تمام',
  actions: [],
  claims: [],
  route: r,
  ...over,
})
function setup(tasks: Task[] = []) {
  const state = {
    tasks,
    deferred: '',
    quotes: [] as string[],
    bodies: [] as Body[],
    outcomes: [] as string[][],
  }
  const cfg = {
    key: 'fixture',
    model: 'test',
    search: false,
    tasks: true,
    onQuote: (summary: string) => (state.quotes.push(summary), 'راجع الطلب ثم اعتمده'),
    intelligence: {
      tasks,
      onTasks: (next: Task[]) => (state.tasks = next),
      onDeferred: (line: string) => (state.deferred = line),
      onOutcome: (reasons: string[]) => state.outcomes.push(reasons),
    },
  }
  const model = (...answers: (() => Response)[]) =>
    (async (_url: unknown, options?: RequestInit) => {
      state.bodies.push(JSON.parse(String(options?.body)) as Body)
      return (answers[state.bodies.length - 1] ?? answers.at(-1)!)()
    }) as typeof fetch
  return { state, cfg, model }
}

test('one model call routes the message and keeps the existing guidance', async () => {
  const { state, cfg, model } = setup()
  const out = await assist(
    cfg,
    [],
    'رتب لي يومي',
    model(() => reply(understanding())),
  )
  assert.equal(out, 'أبشر، هذي الخطة.')
  assert.equal(state.bodies.length, 1)
  assert.equal(state.bodies[0].text.format.name, 'respond')
  assert.match(state.bodies[0].instructions, /أنت تولاها/)
})

test('two needs in one message stay separate and the second is not dropped', async () => {
  const { state, cfg, model } = setup()
  const output = understanding(route({ role: 'quotes', reply: '', publicQuery: 'فني تكييف بجدة' }), {
    taskOps: [
      { op: 'create', ref: 'a', goal: 'فني تكييف', constraints: { city: 'جدة' } },
      { op: 'create', ref: 'b', goal: 'سطحة للسيارة', constraints: {} },
    ],
  })
  const out = await assist(
    cfg,
    [],
    'ابي فني مكيف بجدة وبعد سطحة',
    model(() => reply(output)),
  )
  assert.equal(out, 'راجع الطلب ثم اعتمده')
  assert.deepEqual(state.quotes, ['فني تكييف بجدة'])
  assert.deepEqual(
    state.tasks.map((t) => t.goal),
    ['فني تكييف', 'سطحة للسيارة'],
  )
  assert.match(state.deferred, /سطحة للسيارة/)
})

test('open tasks reach the model on the follow-up', async () => {
  const task: Task = {
    id: 't1',
    userId: 'self',
    goal: 'سطحة للسيارة',
    status: 'open',
    constraints: {},
    updatedAt: new Date().toISOString(),
  }
  const { state, cfg, model } = setup([task])
  await assist(
    cfg,
    [],
    'وش صار على الثانية',
    model(() => reply(understanding())),
  )
  assert.match(JSON.stringify(state.bodies[0].input), /سطحة للسيارة/)
})

for (const [name, reason, broken] of [
  ['the model call fails', 'provider_error', () => new Response('no', { status: 500 })],
  ['the output is invalid', 'invalid_output', () => reply({ nothing: true })],
  [
    'the reply claims an action',
    'undeclared_claim',
    () => reply(understanding(route({ reply: 'تم الحجز، ننتظرك.' }))),
  ],
  [
    'the reply invents a price',
    'invented_price',
    () => reply(understanding(route({ reply: 'سعرها 900 ريال.' }))),
  ],
] as const)
  test(`falls back to the current router when ${name}`, async () => {
    const { state, cfg, model } = setup()
    const out = await assist(
      cfg,
      [],
      'رتب لي يومي',
      model(broken, () => reply(route())),
    )
    assert.equal(out, 'أبشر، هذي الخطة.')
    assert.equal(state.bodies.length, 2)
    assert.equal(state.bodies[1].text.format.name, 'concierge')
    assert.deepEqual(state.tasks, [])
    // Reason codes only: no prices, names or message text reach the log.
    assert.deepEqual(state.outcomes, [[reason]])
  })

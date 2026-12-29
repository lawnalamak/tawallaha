/** طابور الردود: من رسالة المستخدم إلى رد المساعد وما يترتب عليه من طلبات ونتائج. */
import type { Message, Result } from '../../shared/contracts/personal/index.js'
import type { Task } from '../intelligence/contracts/index.js'
import { think, type Thought } from './brain.js'
import { textFor } from './copy.js'
import type { Env, Storage } from './env.js'
import { readFile } from './files.js'
import { describe } from './media.js'
import { honestReply, type Change } from './outcome.js'
import { append, createRequest, event, messages, now, requestMessages } from './records.js'
import type { Job, State } from './state.js'

const ATTEMPTS = 2

function say(from: 'assistant' | 'system', text: string, extra: Partial<Message> = {}): Message {
  return {
    id: crypto.randomUUID(),
    from,
    at: now(),
    text,
    channel: 'app',
    attachments: [],
    cards: [],
    ...extra,
  }
}

/** طلب المهمة: المضافة داخل طلب تتبعه، وغيرها طلبها بمعرّفها. */
const owner = (state: State, taskId: string) => state.taskRequest?.[taskId] ?? taskId

/** ما يحتاجه النموذج من الحساب وقت الرد. */
export async function prepare(db: Storage, state: State, job: Job) {
  // رسالة داخل طلب ترى سجله ومهامه وحدها. رسالة المحادثة العامة ترى الحساب كما كانت.
  const all = job.requestId
    ? await requestMessages(db, job.requestId, 30)
    : (await messages(db, 30)).map(([, m]) => m)
  const at = all.findIndex((m) => m.id === job.id)
  const history = (at < 0 ? all : all.slice(0, at))
    .filter((m) => m.from !== 'system' && (m.context ?? m.text))
    .slice(-7)
    .map((m) => ({
      role: m.from === 'me' ? ('user' as const) : ('assistant' as const),
      content: m.context ?? m.text,
    }))
  return {
    text: job.text,
    files: job.files ?? [],
    history,
    memory: state.preferences.memoryEnabled
      ? state.memory
          .filter((m) => m.category !== 'preferred_name')
          .slice(-20)
          .map((m) => m.value)
      : [],
    tasks: state.tasks.filter(
      (t) =>
        (t.status === 'open' || t.status === 'waiting') &&
        (!job.requestId || owner(state, t.id) === job.requestId),
    ),
    language: state.language,
  }
}

export async function answer(env: Env, db: Storage, input: Awaited<ReturnType<typeof prepare>>) {
  if (!env.OPENAI_API_KEY || !env.OPENAI_MODEL) return 'disabled' as const
  let text = input.text
  try {
    for (const id of input.files.slice(0, 4)) {
      const file = await readFile(db, id)
      if (file) text = [text, await describe(env, file.meta, file.bytes)].filter(Boolean).join('\n')
    }
  } catch {
    return { ok: false as const }
  }
  text = text.slice(0, 4000)
  const thought = await think(env, { ...input, text })
  return thought.ok && input.files.length ? { ...thought, context: text } : thought
}

/**
 * يطبق نتيجة الرد على حالة طازجة (قد تكون تغيّرت أثناء انتظار النموذج).
 * يعيد false إذا كان يجب إعادة المحاولة.
 */
export async function settle(
  db: Storage,
  state: State,
  job: Job,
  sent: Task[],
  thought: (Thought & { context?: string }) | 'disabled',
): Promise<boolean> {
  const copy = textFor(state.language, job.text)
  if (thought === 'disabled' || !thought.ok) {
    if (thought !== 'disabled' && ++job.attempts < ATTEMPTS) return false
    await append(
      db,
      state,
      say('system', thought === 'disabled' ? copy.disabled : copy.unavailable, { replyTo: job.id }),
    )
    return true
  }
  if (thought.language) state.language = thought.language

  const linked = job.requestId ? state.requests.find((r) => r.id === job.requestId) : undefined
  let focus = linked
  let refused = thought.refused ?? 0
  const applied: Change[] = []
  if (thought.tasks) {
    const next = thought.tasks
    // لا يُكتب إلا على مهمة أُرسلت للنموذج، وداخل طلب على مهامه وحدها.
    const given = new Set(sent.map((t) => t.id))
    const mine = new Set([...given].filter((id) => !job.requestId || owner(state, id) === job.requestId))
    for (const task of sent) {
      const after = next.find((t) => t.id === task.id)
      if (after && after.updatedAt === task.updatedAt) continue
      if (!mine.has(task.id)) {
        refused++
        continue
      }
      const request = state.requests.find((r) => r.id === task.id)
      if (!after) {
        state.tasks = state.tasks.filter((t) => t.id !== task.id)
        // عشر مهام فأكثر: الغائبة أزاحها حد المحرك، لا إلغاء.
        if (next.length < 10) {
          if (request) event(request, 'cancelled', 'cancelled')
          applied.push('cancelled')
        }
        focus ??= request
      } else {
        if (request) event(request, 'edited')
        applied.push('edited')
        focus ??= request
      }
    }
    for (const task of next) {
      const at = state.tasks.findIndex((t) => t.id === task.id)
      if (given.has(task.id)) {
        if (at >= 0 && mine.has(task.id)) state.tasks[at] = task
      } else if (at >= 0) {
        if (task.updatedAt !== state.tasks[at].updatedAt) refused++
      } else {
        state.tasks.push(task)
        applied.push('created')
        // مهمة أضيفت من رسالة داخل طلب قائم تبقى ضمنه.
        if (linked) {
          state.taskRequest = { ...state.taskRequest, [task.id]: linked.id }
          continue
        }
        const request = createRequest(state, task.id, task.goal, job.text)
        event(request, 'understood')
        focus ??= request
      }
    }
    state.tasks = state.tasks.slice(-20)
    if (state.taskRequest)
      state.taskRequest = Object.fromEntries(
        Object.entries(state.taskRequest).filter(([id]) => state.tasks.some((t) => t.id === id)),
      )
  }

  const cards: Message['cards'] = []
  if (thought.sources.length) {
    focus ??= createRequest(state, crypto.randomUUID(), job.text, job.text)
    event(focus, 'searching')
    const found: Result[] = thought.sources.map((url) => {
      const name = new URL(url).hostname.replace(/^www\./, '')
      return {
        id: crypto.randomUUID(),
        requestId: focus!.id,
        kind: 'web',
        origin: 'web_search',
        title: name,
        images: [],
        specs: [],
        source: { name, url },
        updatedAt: now(),
        availability: 'unknown',
        pros: [],
        cons: [],
      }
    })
    state.results = [...state.results.filter((r) => r.requestId !== focus!.id), ...found].slice(-200)
    event(focus, 'providers_found')
    cards.push({ type: 'results', ref: focus.id })
  }

  // تُربط رسالة المستخدم بالطلب الذي فُهم منها، ويُحفظ ما قُرئ من مرفقاتها للسياق.
  if (focus || thought.context) {
    const mine = (await messages(db, 30)).find(([, m]) => m.id === job.id)
    if (mine)
      await db.put(mine[0], {
        ...mine[1],
        ...(focus ? { requestId: focus.id } : {}),
        ...(thought.context ? { context: thought.context } : {}),
      })
  }
  await append(
    db,
    state,
    say(
      'assistant',
      honestReply({
        language: state.language,
        message: job.text,
        reply: thought.reply,
        applied,
        refused,
        open: sent.length > 0,
      }),
      {
        replyTo: job.id,
        cards,
        ...(focus ? { requestId: focus.id } : {}),
      },
    ),
  )
  return true
}

/**
 * ردّ تولاها داخل التطبيق: يستدعي المساعد الحالي ومحرك الذكاء نفسيهما (server/wa/agents)
 * دون تعديلهما، ثم يعيد النتيجة دون أي كتابة. الحفظ على عاتق الحساب.
 */
import { assist, type Turn } from '../wa/agents.js'
import type { Task } from '../intelligence/contracts/index.js'
import { textFor } from './copy.js'
import type { Env } from './env.js'

export type Thought =
  | { ok: false }
  | {
      ok: true
      reply: string
      tasks?: Task[]
      /** عمليات على المهام رفضها المحرك. */
      refused?: number
      language?: string
      sources: string[]
    }

/** تعليمات واتساب النصية لا معنى لها داخل التطبيق. */
const commandHint = /إلغاء الطلب|ألغ التذكير|Cancel request|Cancel reminder|^شلت |^Removed /u

export async function think(
  env: Env,
  input: {
    text: string
    history: Turn[]
    memory: string[]
    tasks: Task[]
    language?: string
  },
): Promise<Thought> {
  const context: Turn = {
    role: 'user',
    content: [
      '(سياق من التطبيق وليس طلبًا: المحادثة داخل تطبيق تولاها للأفراد، وليست على واتساب.',
      input.memory.length ? 'ذكرت سابقًا: ' + input.memory.join('؛ ') : '',
      ')',
    ]
      .filter(Boolean)
      .join(' '),
  }
  // يعتمد نجاح الرد على وصول النموذج فعلًا، لا على نص الاعتذار الذي قد يعيده المساعد.
  let reached = false
  const request: typeof fetch = async (url, init) => {
    const response = await fetch(url, init)
    reached ||= response.ok
    return response
  }
  let language = input.language
  let tasks: Task[] | undefined
  const deferred: string[] = []
  let refused = 0
  const sources = new Set<string>()
  let reply: string
  try {
    reply = await assist(
      {
        key: env.OPENAI_API_KEY!,
        model: env.OPENAI_MODEL!,
        search: env.ENABLE_SEARCH === 'on',
        previousLanguage: input.language,
        onLanguage: (value) => (language = value),
        onSources: (found) => found.forEach((url) => sources.add(url)),
        intelligence: {
          tasks: input.tasks,
          onTasks: (value) => (tasks = value),
          onDeferred: (line) => deferred.push(line),
          onRefused: (count) => (refused = count),
        },
      },
      [context, ...input.history.slice(-7)],
      input.text,
      request,
    )
  } catch {
    return { ok: false }
  }
  if (!reached) return { ok: false }

  const copy = textFor(language, input.text)
  const removed = tasks ? input.tasks.filter((t) => !tasks!.some((n) => n.id === t.id)) : []
  const lines = reply.split('\n')
  const kept = lines.filter((line) => !commandHint.test(line))
  if (removed.length && (tasks?.length ?? 0) < 10)
    kept.unshift(copy.cancelled(removed.map((t) => '«' + t.goal + '»').join('، ')))
  else if (kept.length < lines.length) kept.unshift(copy.notCancelled)
  return {
    ok: true,
    reply: [...kept, ...deferred].join('\n').trim().slice(0, 4000) || copy.done,
    tasks,
    refused,
    language,
    sources: [...sources].slice(0, 6),
  }
}

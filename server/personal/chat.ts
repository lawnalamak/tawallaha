/** طابور الردود: من رسالة المستخدم إلى رد المساعد وما يترتب عليه من طلبات ونتائج. */
import type { Message, Result } from '../../shared/contracts/personal/index.js'
import type { Task } from '../intelligence/contracts/index.js'
import { think, type Thought } from './brain.js'
import { textFor } from './copy.js'
import { asksToChange } from '../intelligence/quality/cancellation.js'
import type { Env, Storage } from './env.js'
import { readFile } from './files.js'
import { describe } from './media.js'
import { honestReply, type Change } from './outcome.js'
import { append, createRequest, event, messages, now, requestMessages } from './records.js'
import { retireQuotes } from './partners.js'
import { openRequests, owner, reference, wordCount } from './scope.js'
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

/** ما يحتاجه النموذج من الحساب وقت الرد. */
export async function prepare(db: Storage, state: State, job: Job) {
  // داخل طلب (أو إشارة واضحة إليه): سجله ومهامه وحدها. وإلا: رسائل دون طلب، والمهام بعناوينها
  // دون تفاصيلها ولا تُكتب.
  let ref = job.requestId
  if (!ref) {
    const recent = (await messages(db, 200)).map(([, m]) => m)
    const mine = recent.findIndex((m) => m.id === job.id)
    const before = (mine < 0 ? recent : recent.slice(0, mine)).filter((m) => m.from !== 'system')
    ref = reference(state, recent[mine], job.text, before)
  }
  const all = await requestMessages(db, ref, 30)
  const open = state.tasks.filter((t) => t.status === 'open' || t.status === 'waiting')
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
    tasks: ref
      ? open.filter((t) => owner(state, t.id) === ref)
      : open.map(({ lastAction: _, ...t }) => ({ ...t, constraints: {} })),
    scope: { ref },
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
  /** الطلب الذي يُسمح بالكتابة عليه. */
  scope: { ref?: string } = { ref: job.requestId },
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
  // الإشارة من المحادثة العامة تُربط بطلبها، فلا يبقى ردها في السجل العام.
  let focus = linked ?? state.requests.find((r) => r.id === scope.ref)
  let refused = thought.refused ?? 0
  const applied: Change[] = []
  let replacesQuote = false
  if (thought.tasks) {
    const next = thought.tasks
    // لا يُكتب إلا على مهمة أُرسلت للنموذج من الطلب المقصود.
    const given = new Set(sent.map((t) => t.id))
    const mine = new Set([...given].filter((id) => owner(state, id) === scope.ref))
    const edited = new Set<string>()
    for (const task of sent) {
      const after = next.find((t) => t.id === task.id)
      const updated =
        after &&
        Object.entries(after.constraints).some(
          ([key, value]) =>
            key.trim() &&
            typeof value === 'string' &&
            value.trim() &&
            value.trim() !== String(task.constraints[key] ?? '').trim(),
        )
      if (after && !updated && after.updatedAt === task.updatedAt) continue
      const current = state.tasks.find((t) => t.id === task.id)
      const request = state.requests.find((r) => r.id === owner(state, task.id))
      if (
        !mine.has(task.id) ||
        !request ||
        !current ||
        current.updatedAt !== task.updatedAt ||
        current.goal !== task.goal ||
        Object.entries(current.constraints).some(([key, value]) => task.constraints[key] !== value) ||
        current.status !== task.status ||
        ['cancelled', 'completed'].includes(request.status)
      ) {
        refused++
        continue
      }
      if (!after) {
        state.tasks = state.tasks.filter((t) => t.id !== task.id)
        // عشر مهام فأكثر: الغائبة أزاحها حد المحرك، لا إلغاء.
        if (next.length < 10) {
          if (request.id === task.id) event(request, 'cancelled', 'cancelled')
          retireQuotes(state, request.id)
          applied.push('cancelled')
        }
        focus ??= request
      } else {
        const change = job.text.trim() || thought.context?.trim() || ''
        const detail = [request.detail, change].filter(Boolean).join('\n')
        if (!updated || !change || (!edited.has(request.id) && detail.length > 8000)) {
          refused++
          continue
        }
        current.constraints = after.constraints
        current.updatedAt = after.updatedAt
        if (!edited.has(request.id)) {
          edited.add(request.id)
          replacesQuote ||= !!request.invited
          request.detail = detail
          retireQuotes(state, request.id)
          event(request, 'edited')
          applied.push('edited')
          focus ??= request
        }
      }
    }
    for (const task of next) {
      const at = state.tasks.findIndex((t) => t.id === task.id)
      if (given.has(task.id)) continue
      if (at >= 0) {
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
  // مرجع غامض: طلب تغيير قصير أو يذكر «طلب» دون أن يُعرف أيها، أو محاولة كتابة رُفضت.
  const vague =
    !scope.ref &&
    asksToChange(job.text) &&
    (wordCount(job.text) <= 4 || /طلب|request|order|booking/i.test(job.text))
  const which =
    !scope.ref && (refused || vague) ? openRequests(state).map((r) => '«' + r.title + '»') : []
  await append(
    db,
    state,
    say(
      'assistant',
      honestReply({
        which,
        language: state.language,
        message: job.text,
        reply: replacesQuote ? textFor(state.language, job.text).revised : thought.reply,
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

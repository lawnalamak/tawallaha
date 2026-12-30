/**
 * إلى أي طلب تشير رسالة المحادثة العامة. لا يُربط إلا بإشارة واضحة، وإلا بقيت دون طلب:
 * رد على رسالة منه، أو تسميته بكلمة تخصه مع طلب تغيير أو متابعة، أو طلب تغيير وليس في الحساب
 * غير طلب واحد، أو جواب قصير على سؤال المساعد الأخير وليس غيره مفتوحًا.
 */
import type { Message } from '../../shared/contracts/personal/index.js'
import { asksToChange } from '../intelligence/quality/cancellation.js'
import type { StoredMessage } from './records.js'
import type { State } from './state.js'

/** طلب المهمة: المضافة داخل طلب تتبعه، وغيرها طلبها بمعرّفها. */
export const owner = (state: State, taskId: string) => state.taskRequest?.[taskId] ?? taskId

/** الطلبات المفتوحة: معرّف الطلب وعنوانه وما يُعرف به. */
export function openRequests(state: State) {
  const found = new Map<string, { id: string; title: string; text: string }>()
  for (const task of state.tasks) {
    if (task.status !== 'open' && task.status !== 'waiting') continue
    const id = owner(state, task.id)
    const title = state.requests.find((r) => r.id === id)?.title ?? task.goal
    const known = found.get(id)
    found.set(id, { id, title, text: (known?.text ?? title) + ' ' + task.goal })
  }
  return [...found.values()]
}

const plain = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()

const generic = new Set(
  (
    'طلب طلبي ابي ابغي نبي في من علي الي عن مع حق هذا هذي ذا الاول الاخير القديم الحالي ' +
    'the for and with request order booking'
  ).split(' '),
)

const words = (text: string) =>
  (plain(text).match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((word) => word.replace(/^(?:وال|بال|فال|كال|لل|ال)(?=.{3})/u, ''))
    .filter((word) => word.length >= 3 && !generic.has(word))

const same = (a: string, b: string) =>
  a === b ||
  (Math.min(a.length, b.length) >= 4 &&
    Math.abs(a.length - b.length) === 1 &&
    (a.startsWith(b) || b.startsWith(a)))

/** إشارة إلى شيء قائم، لا حاجة جديدة. */
const followUp =
  /(?<![\p{L}])(?:ال|لل|ب)?طلب(?:ي|ك)?(?![\p{L}])|بخصوص|موضوع|وين وصل|وش صار|\b(?:about|request|order|booking|status)\b/iu
const newNeed =
  /^\s*(?:انا\s+)?(?:ابي|ابغي|نبي|اريد|احتاج|محتاج|ابحث|دور|ذكرني|i need|i want|find|search|remind)/iu

export const wordCount = (text: string) => text.trim().split(/\s+/).length

export function reference(
  state: State,
  message: StoredMessage | Message | undefined,
  text: string,
  before: StoredMessage[],
) {
  const replied = message?.replyTo ? before.find((m) => m.id === message.replyTo) : undefined
  if (replied?.requestId) return replied.requestId

  const open = openRequests(state)
  const said = words(text)
  const named = open.filter((request) => {
    const own = words(request.text).filter(
      (word) => !open.some((o) => o !== request && words(o.text).some((w) => same(w, word))),
    )
    return said.some((word) => own.some((w) => same(w, word)))
  })
  const changing = asksToChange(text)
  if (named.length === 1 && (changing || followUp.test(plain(text)))) return named[0].id
  if (open.length !== 1) return undefined

  const [only] = open
  // «ألغ طلب كذا» وكذا ليس من الطلب الوحيد: مرجع غامض.
  const other = /(?:طلب|حق)\s+(\S+)/u.exec(plain(text))?.[1]
  if (other && words(other).some((word) => !words(only.text).some((w) => same(w, word))))
    return undefined
  if (changing) return only.id
  const last = before.at(-1)
  const answering =
    last?.from === 'assistant' && last.requestId === only.id && /[?؟]/.test(last.text + text)
  return answering && wordCount(text) <= 4 && !newNeed.test(plain(text)) ? only.id : undefined
}

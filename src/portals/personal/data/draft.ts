/** مسودة لكل حساب: العامة (الرئيسية والمحادثة) ومسودة لكل محادثة طلب، وتبقى بعد إغلاق التطبيق. */
import type { Attachment } from '../../../../shared/contracts/personal'
import { draftFiles, type Draft, type ThreadDraft } from './draft-files'
import { idb } from './idb'
import { ENDED, GUEST_DRAFT } from './outbox'

export type { Draft } from './draft-files'
export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** مسودة الضيف بعد انتهاء جلسة حساب تُحفظ له وحده، ولكل فتح للصفحة مفتاحه فلا تكتب فوق سابقتها. */
const page = crypto.randomUUID()
const afterKey = (id: string) => 'draft:after:' + id + ':'
let after: string | null = null
const keyFor = (owner: string | null) =>
  owner ? 'draft:' + owner : after ? afterKey(after) + page : GUEST_DRAFT
let owner: string | null = null
let cached: Draft | null = null
/** كُتب شيء في هذه الصفحة قبل معرفة الحساب (انقطاع أو أول الفتح). */
let typedAsGuest = false
const listeners = new Set<(draft: Draft) => void>()
const wipedListeners = new Set<(id: string) => void>()
const publish = () => listeners.forEach((fn) => fn(cached ?? EMPTY_DRAFT))
const written = (draft: ThreadDraft) => !!(draft.text.trim() || draft.attachments.length)
const filled = (draft?: Draft | null) =>
  !!draft && (written(draft) || Object.values(draft.threads ?? {}).some(written))

export const currentDraft = () => cached ?? EMPTY_DRAFT

/** وقت آخر مسح لهذا الحساب (خروج أو حذف) من أي تبويب. ما بدأ قبله لا يُحفظ بعده. */
const wipedKey = (id: string) => 'wiped:' + id
/** المسح وإضافة المرفق لا يتداخلان، ولو من تبويبين. */
const exclusive = <T>(run: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? (navigator.locks.request('tawallaha-draft', run) as Promise<T>) : run()

/** مرفقات أُضيفت ولم تُكتب على الجهاز (تخزين ممتلئ أو محظور). */
const volatileFiles = new Set<string>()
/** المسودة لم تُكتب في آخر محاولة: مرجع مرفقها يضيع بإغلاق الصفحة. */
let draftLost = false
const lostFile = (a: Attachment) => idb.volatile('blob:' + a.id)
const orphaned = () => draftLost && draftFiles(currentDraft()).length > 0
/** مرفق في المسودة المعروضة يضيع بإغلاق الصفحة. */
export const draftUnsaved = () => orphaned() || draftFiles(currentDraft()).some(lostFile)
/** مرفق مسودة في الذاكرة وحدها، لأي حساب: يُسأل قبل الإغلاق. */
export const fileAtRisk = () => orphaned() || [...volatileFiles].some((id) => idb.volatile('blob:' + id))

/** يعيد محاولة كتابة ما لم يتسع له القرص. */
export async function retryFiles() {
  if (!fileAtRisk()) return
  for (const id of volatileFiles) await idb.retry('blob:' + id)
  if (cached) draftLost = !(await idb.set(keyFor(owner), cached))
  publish()
}

function save(key: string, value: Draft) {
  void idb.set(key, value).then((saved) => {
    if (draftLost === !saved) return
    draftLost = !saved
    publish()
  })
}

export function setDraft(update: (draft: Draft) => Draft) {
  cached = update(cached ?? EMPTY_DRAFT)
  if (owner === null) typedAsGuest = true
  save(keyFor(owner), cached)
  publish()
  // تبويب آخر قد يكون عرف بانتهاء جلسة حساب ولم تعرف به هذه الصفحة.
  if (owner === null && !after)
    void idb.get<string>(ENDED).then((id) => {
      if (id && owner === null) setDraftAfter(id)
    })
}

/** مسودة محادثة طلب بعينه، أو العامة (`undefined`). */
export const part = (draft: Draft, thread?: string): Draft =>
  thread ? (draft.threads?.[thread] ?? EMPTY_DRAFT) : draft

/** يعدّل مسودة محادثة واحدة ولا يمس غيرها. */
export function setThreadDraft(thread: string | undefined, update: (draft: Draft) => Draft) {
  setDraft((all) => {
    if (!thread) {
      const { threads, ...general } = all
      const next = update(general)
      return threads ? { ...next, threads } : next
    }
    const { text, attachments, replyTo } = update(part(all, thread))
    const threads = { ...all.threads }
    if (text || attachments.length || replyTo) threads[thread] = { text, attachments, replyTo }
    else delete threads[thread]
    return { ...all, threads }
  })
}

/** من تُنسب إليه المسودة الآن: الحساب المؤكد، أو آخر حساب لم يخرج. `null`: ضيف. */
export const draftScope = () => owner ?? after

/**
 * مرفق بدأ لحساب ثم تبدل الحساب قبل اكتماله (تسجيل، موقع): يُضم إلى مسودة من بدأه.
 * وإن مُسح ذلك الحساب بعد بدئه (`since`) فلا يُحفظ منه شيء.
 */
export function addAttachment(
  scope: string | null,
  item: Attachment,
  since = Date.now(),
  thread?: string,
) {
  return exclusive(async () => {
    if (scope && ((await idb.get<number>(wipedKey(scope))) ?? 0) >= since)
      return idb.del('blob:' + item.id)
    if (idb.volatile('blob:' + item.id)) volatileFiles.add(item.id)
    if (!scope || scope === draftScope())
      return setThreadDraft(thread, (d) => ({ ...d, attachments: [...d.attachments, item] }))
    const key = 'draft:' + scope
    const saved = await idb.get<Draft>(key)
    const one = { ...EMPTY_DRAFT, attachments: [item] }
    await idb.set(key, join(saved, thread ? { ...EMPTY_DRAFT, threads: { [thread]: one } } : one))
  })
}

/** خرج هذا الحساب أو حُذف في تبويب آخر: لا يبقى منه في هذه الصفحة ما يُكتب من جديد. */
export function dropDraft(id: string) {
  wipedListeners.forEach((fn) => fn(id))
  if (after === id) after = null
  if (owner !== id) return
  owner = null
  cached = null
  typedAsGuest = false
  publish()
}

export function onWiped(listener: (id: string) => void) {
  wipedListeners.add(listener)
  return () => void wipedListeners.delete(listener)
}

export function subscribeDraft(listener: (draft: Draft) => void) {
  listeners.add(listener)
  if (cached) listener(cached)
  else {
    const asked = owner
    void idb.get<Draft>(keyFor(asked)).then((saved) => {
      if (saved && !cached && asked === owner) {
        cached = saved
        publish()
      }
    })
  }
  return () => void listeners.delete(listener)
}

/** انتهت جلسة هذا الحساب دون خروج: ما يكتبه الضيف بعدها لا ينتقل إلى غيره. `null`: ضيف عادي. */
export function setDraftAfter(id: string | null) {
  if (id === after) return
  after = id
  // ما كُتب قبل أن يتبين أن الجلسة انتهت يلحق به.
  if (!id || owner !== null || !typedAsGuest || !cached) return
  void idb.set(keyFor(null), cached)
  void idb.del(GUEST_DRAFT)
}

/** ما كتبه ضيف بعد انتهاء جلسة هذا الحساب، من كل فتح للصفحة. */
async function leftAfter(id: string) {
  const found = await idb.list<Draft>(afterKey(id))
  return found ? [...new Map([...found.disk, ...found.held])] : []
}

const merge = <T extends ThreadDraft>(a: T, b: ThreadDraft): T => ({
  ...a,
  text: [a.text, b.text].filter(Boolean).join('\n'),
  attachments: [...a.attachments, ...b.attachments].slice(0, 10),
})
const join = (a: Draft | undefined, b: Draft): Draft => {
  if (!a || !filled(a)) return b
  const threads = { ...a.threads }
  for (const [id, draft] of Object.entries(b.threads ?? {}))
    threads[id] = threads[id] ? merge(threads[id], draft) : draft
  return { ...merge(a, b), threads }
}

/**
 * عند تغير الحساب تظهر مسودته هو. مسودة الضيف وحدها تنتقل إلى الحساب، لأنها لا تُرسل إلا بضغطه:
 * إن لم تكن له مسودة، أو تُضم إليها إن كُتبت في هذه الصفحة. مسودة حساب لا تظهر لغيره أبدًا.
 */
export async function setDraftOwner(next: string | null) {
  if (next === owner) return
  const previous = owner
  // قبل أي انتظار: قد يُمحى أثر انتهاء الجلسة أثناء القراءة.
  const guestKey = keyFor(null)
  const theirs = !after || after === next
  owner = next
  cached = null
  publish()
  let saved = await idb.get<Draft>(keyFor(next))
  if (next) {
    for (const [key, left] of await leftAfter(next)) {
      if (filled(left)) {
        saved = join(saved, left)
        await idb.set(keyFor(next), saved)
      }
      await idb.del(key)
    }
  }
  if (previous === null && next && theirs && guestKey === GUEST_DRAFT) {
    const guest = await idb.get<Draft>(guestKey)
    if (guest && filled(guest) && (!filled(saved) || typedAsGuest)) {
      saved = join(saved, guest)
      await idb.set(keyFor(next), saved)
      await idb.del(guestKey)
    }
  }
  if (previous === null && next) typedAsGuest = false
  if (owner !== next || cached) return
  cached = saved ?? null
  publish()
}

/** يمسح مسودة هذا الحساب ومرفقاتها وحدها، ولو صار المعروض حسابًا آخر. */
export function forgetDraft(of = owner) {
  return exclusive(async () => {
    // أولًا: تسجيل ينتهي في تبويب آخر بعد المسح لا يعيد شيئًا.
    if (of) await idb.set(wipedKey(of), Date.now())
    const key = keyFor(of)
    const shown = of === owner
    const draft = (shown && cached) || (await idb.get<Draft>(key))
    if (shown) {
      cached = null
      publish()
    }
    for (const item of draftFiles(draft)) await idb.del('blob:' + item.id)
    await idb.del(key)
    if (!of) return
    for (const [left, saved] of await leftAfter(of)) {
      for (const item of draftFiles(saved)) await idb.del('blob:' + item.id)
      await idb.del(left)
    }
  })
}

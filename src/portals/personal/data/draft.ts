/** مسودة واحدة لكل حساب، تنتقل بين الرئيسية والمحادثة وتبقى بعد إغلاق التطبيق. */
import type { Attachment } from '../../../../shared/contracts/personal'
import { idb } from './idb'
import { ENDED, GUEST_DRAFT } from './outbox'

export type Draft = { text: string; attachments: Attachment[]; requestId?: string; replyTo?: string }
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
const publish = () => listeners.forEach((fn) => fn(cached ?? EMPTY_DRAFT))
const filled = (draft?: Draft | null) => !!draft && !!(draft.text.trim() || draft.attachments.length)

export const currentDraft = () => cached ?? EMPTY_DRAFT

export function setDraft(update: (draft: Draft) => Draft) {
  cached = update(cached ?? EMPTY_DRAFT)
  if (owner === null) typedAsGuest = true
  void idb.set(keyFor(owner), cached)
  publish()
  // تبويب آخر قد يكون عرف بانتهاء جلسة حساب ولم تعرف به هذه الصفحة.
  if (owner === null && !after)
    void idb.get<string>(ENDED).then((id) => {
      if (id && owner === null) setDraftAfter(id)
    })
}

/** من تُنسب إليه المسودة الآن: الحساب المؤكد، أو آخر حساب لم يخرج. `null`: ضيف. */
export const draftScope = () => owner ?? after

/** مرفق بدأ لحساب ثم تبدل الحساب قبل اكتماله (تسجيل، موقع): يُضم إلى مسودة من بدأه. */
export async function addAttachment(scope: string | null, item: Attachment) {
  if (!scope || scope === draftScope())
    return setDraft((d) => ({ ...d, attachments: [...d.attachments, item] }))
  const key = 'draft:' + scope
  const saved = await idb.get<Draft>(key)
  await idb.set(key, join(saved, { ...EMPTY_DRAFT, attachments: [item] }))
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

const join = (a: Draft | undefined, b: Draft): Draft =>
  a && filled(a)
    ? {
        ...a,
        text: [a.text, b.text].filter(Boolean).join('\n'),
        attachments: [...a.attachments, ...b.attachments].slice(0, 10),
      }
    : b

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
export async function forgetDraft(of = owner) {
  const key = keyFor(of)
  const shown = of === owner
  const draft = (shown && cached) || (await idb.get<Draft>(key))
  if (shown) {
    cached = null
    publish()
  }
  for (const item of draft?.attachments ?? []) await idb.del('blob:' + item.id)
  await idb.del(key)
  if (!of) return
  for (const [left, saved] of await leftAfter(of)) {
    for (const item of saved.attachments) await idb.del('blob:' + item.id)
    await idb.del(left)
  }
}

/** مسودة واحدة لكل حساب، تنتقل بين الرئيسية والمحادثة وتبقى بعد إغلاق التطبيق. */
import type { Attachment } from '../../../../shared/contracts/personal'
import { idb } from './idb'

export type Draft = { text: string; attachments: Attachment[]; requestId?: string; replyTo?: string }
export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

const keyFor = (owner: string | null) => (owner ? 'draft:' + owner : 'draft')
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

/**
 * عند تغير الحساب تظهر مسودته هو. مسودة الضيف وحدها تنتقل إلى الحساب، لأنها لا تُرسل إلا بضغطه:
 * إن لم تكن له مسودة، أو تُضم إليها إن كُتبت في هذه الصفحة. مسودة حساب لا تظهر لغيره أبدًا.
 */
export async function setDraftOwner(next: string | null) {
  if (next === owner) return
  const previous = owner
  owner = next
  cached = null
  publish()
  let saved = await idb.get<Draft>(keyFor(next))
  if (previous === null && next) {
    const guest = await idb.get<Draft>(keyFor(null))
    if (guest && filled(guest) && (!filled(saved) || typedAsGuest)) {
      saved =
        saved && filled(saved)
          ? {
              ...saved,
              text: [saved.text, guest.text].filter(Boolean).join('\n'),
              attachments: [...saved.attachments, ...guest.attachments].slice(0, 10),
            }
          : guest
      await idb.set(keyFor(next), saved)
      await idb.del(keyFor(null))
    }
    typedAsGuest = false
  }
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
}

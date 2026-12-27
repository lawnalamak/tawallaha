/**
 * ترقية جهاز شغّل نسخة المحاكي على العنوان نفسه: لا يبقى ولا يُرسل إلا ما لحساب حقيقي.
 * منطق صرف يُختبر دون متصفح؛ يطبقه idb عند فتح القاعدة.
 */
import type { Attachment } from '../../../../shared/contracts/personal'
import { OUTBOX, outboxKey, type Queued } from './outbox'

const simulated = (owner: unknown) => typeof owner === 'string' && owner.startsWith('demo-')
const real = (owner: unknown) => typeof owner === 'string' && owner !== '' && !simulated(owner)

/** قائمة الصندوق القديمة إلى مفتاح لكل رسالة. */
export const splitOutbox = (value: unknown): [string, Queued][] =>
  (value as Queued[]).map((item) => [outboxKey(item.id), item])

export function simulatorLeftovers(entries: Map<string, unknown>) {
  const remove: string[] = []
  const put: [string, unknown][] = []
  const outbox = (entries.get('outbox') ?? []) as Queued[]
  const keys = [...entries.keys()]
  const single = keys
    .filter((key) => key.startsWith(OUTBOX))
    .map((key) => [key, entries.get(key) as Queued] as const)
  const touched =
    keys.some((key) => key.startsWith('demo:')) ||
    simulated(entries.get('owner')) ||
    [...outbox, ...single.map(([, item]) => item)].some((item) => simulated(item.owner))
  if (!touched) return { remove, put }

  // ما لا حساب له لا يُعرف أصله على جهاز شغّل المحاكي، فيزال معه.
  const kept = outbox.filter((item) => real(item.owner))
  if (kept.length !== outbox.length) put.push(['outbox', kept])
  for (const [key, item] of single) if (!real(item.owner)) remove.push(key)
  const mine = [...kept, ...single.map(([, item]) => item).filter((item) => real(item.owner))]
  const files = new Set(mine.flatMap((item) => item.attachments.map((a) => 'blob:' + a.id)))
  for (const [key, value] of entries) {
    if (key.startsWith('demo:') || key === 'draft' || (key === 'owner' && !real(value))) remove.push(key)
    else if (key.startsWith('draft:')) {
      if (!real(key.slice('draft:'.length))) remove.push(key)
      else
        for (const a of (value as { attachments?: Attachment[] } | undefined)?.attachments ?? [])
          files.add('blob:' + a.id)
    }
  }
  remove.push(...keys.filter((key) => key.startsWith('blob:') && !files.has(key)))
  return { remove, put }
}

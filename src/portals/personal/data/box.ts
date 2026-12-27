/**
 * صندوق الإرسال على الجهاز. كل عملية تخص رسالة بعينها، ثم يُقرأ الصندوق كله،
 * فيرى التبويب ما كتبه غيره ولا يعيد ما حذفه.
 */
import { idb } from './idb'
import { OUTBOX, outboxKey, type Queued } from './outbox'

export function outboxBox() {
  /** ما رأيناه مكتوبًا على الجهاز. غيابه عنه بعد ذلك: حُذف من تبويب آخر. */
  const onDisk = new Set<string>()
  const files = (item: Queued) => item.attachments.map((a) => 'blob:' + a.id)
  const same = (value: Queued) => value

  return {
    async add(item: Queued) {
      for (const key of files(item)) await idb.retry(key)
      if (await idb.set(outboxKey(item.id), item)) onDisk.add(item.id)
    },
    async change(id: string, edit: (item: Queued) => Queued) {
      const key = outboxKey(id)
      if (onDisk.has(id)) return idb.change(key, edit)
      // لم تُكتب قط: هي في هذه الصفحة وحدها، فنحاول كتابتها معدلة.
      const item = await idb.get<Queued>(key)
      if (item && (await idb.set(key, edit(item)))) onDisk.add(id)
    },
    /** `keepFiles`: المحاكي يعرض مرفقات المرسلة من نسختها المحلية. */
    async remove(item: Queued, keepFiles = false) {
      onDisk.delete(item.id)
      await idb.del(outboxKey(item.id))
      if (!keepFiles) for (const key of files(item)) await idb.del(key)
    },
    /** يعيد محاولة ما لم يتسع له القرص، ثم يقرأ الصندوق. `null`: تعذرت القراءة. */
    async read() {
      const before = await idb.list<Queued>(OUTBOX)
      if (!before) return null
      for (const item of before.held.values()) {
        const key = outboxKey(item.id)
        if (!onDisk.has(item.id)) {
          if (await idb.retry(key)) onDisk.add(item.id)
        } else await idb.change(key, same)
      }
      const after = await idb.list<Queued>(OUTBOX)
      if (!after) return null
      for (const id of after.disk.keys()) onDisk.add(id.slice(OUTBOX.length))
      const items = [...new Map([...after.disk, ...after.held]).values()].sort((a, b) =>
        a.at.localeCompare(b.at),
      )
      for (const item of items) for (const key of files(item)) await idb.retry(key)
      return items
    },
    unsaved: (item: Queued) =>
      idb.volatile(outboxKey(item.id)) || files(item).some((key) => idb.volatile(key)),
  }
}

/** تخزين محلي على الجهاز: IndexedDB، مع بديل في الذاكرة إذا منعه المتصفح أو امتلأ. */
import { adoptGuest, simulatorLeftovers, splitOutbox } from './upgrade'

/** المحاكي (بناء الاختبار) له قاعدته، فلا يختلط ببيانات حقيقية على العنوان نفسه. */
const SIMULATOR = typeof __SIMULATOR__ !== 'undefined' && __SIMULATOR__
const DATABASE = SIMULATOR ? 'tawallaha-personal-sim' : 'tawallaha-personal'

const memory = new Map<string, unknown>()
let opening: Promise<IDBDatabase | null> | undefined

function open() {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('kv')
      request.onsuccess = () => {
        const db = request.result
        if (SIMULATOR) return resolve(db)
        // لا قراءة قبل إزالة بقايا المحاكي؛ وإن تعذرت فلا يُقرأ القرص أصلًا.
        dropSimulator(db).then(
          // تعذر نسب ما للضيف يبقيه مخفيًا، ولا يضر غيره.
          () =>
            rewrite(db, adoptGuest).then(
              () => resolve(db),
              () => resolve(db),
            ),
          () => resolve(null),
        )
      }
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

type Plan = { remove: string[]; put: [string, unknown][] }

/** يقرأ ما يلزم ويطبق ما تقرر عليه في معاملة واحدة. */
function rewrite(
  db: IDBDatabase,
  decide: (entries: Map<string, unknown>) => Plan,
  apply = (store: IDBObjectStore, { remove, put }: Plan, _: Map<string, unknown>) => {
    for (const key of remove) store.delete(key)
    for (const [key, value] of put) store.put(value, key)
  },
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite')
    const store = tx.objectStore('kv')
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
    const all = store.getAllKeys()
    all.onsuccess = () => {
      const entries = new Map<string, unknown>(all.result.map((key) => [String(key), undefined]))
      const done = () => apply(store, decide(entries), entries)
      // محتوى المرفقات لا يلزم للقرار، فلا يُحمَّل عند كل فتح.
      const wanted = [...entries.keys()].filter((key) => /^(owner|outbox|draft|ended)/.test(key))
      let left = wanted.length
      if (!left) return done()
      for (const key of wanted) {
        const request = store.get(key)
        request.onsuccess = () => {
          entries.set(key, request.result)
          if (!--left) done()
        }
      }
    }
  })
}

const dropSimulator = (db: IDBDatabase) =>
  rewrite(db, simulatorLeftovers, (store, { remove, put }, entries) => {
    for (const key of remove) store.delete(key)
    for (const [key, value] of put) store.put(value, key)
    // صندوق النسخ السابقة قائمة واحدة: يصير مفتاحًا لكل رسالة في المعاملة نفسها.
    const outbox = new Map(put).get('outbox') ?? entries.get('outbox')
    if (!outbox) return
    for (const [key, value] of splitOutbox(outbox)) store.put(value, key)
    store.delete('outbox')
  })

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest) {
  const db = await open()
  if (!db) return undefined
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction('kv', mode)
    const request = work(tx.objectStore('kv'))
    tx.oncomplete = () => resolve(request.result as T)
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}

export const idb = {
  async get<T>(key: string): Promise<T | undefined> {
    if (memory.has(key)) return memory.get(key) as T
    return run<T>('readonly', (s) => s.get(key)).catch(() => undefined)
  },
  /** `true` فقط إذا كُتبت على الجهاز؛ وإلا فهي في ذاكرة الصفحة وتضيع بإغلاقها. */
  async set(key: string, value: unknown): Promise<boolean> {
    // تبقى مقروءة من الذاكرة حتى تنتهي الكتابة، فلا يجدها رفعٌ متزامن مفقودة.
    memory.set(key, value)
    const saved = await run('readwrite', (s) => s.put(value, key))
      .then(async () => !!(await open()))
      .catch(() => false)
    if (saved && memory.get(key) === value) memory.delete(key)
    return saved
  },
  volatile: (key: string) => memory.has(key),
  /** يعيد محاولة كتابة ما بقي في الذاكرة وحدها. */
  async retry(key: string) {
    return !memory.has(key) || idb.set(key, memory.get(key))
  },
  /**
   * ما تحت البادئة: المكتوب على الجهاز، وما بقي في ذاكرة هذه الصفحة وحدها.
   * `null`: تعذرت قراءة القرص، فلا يُستنتج من غيابه أن شيئًا حُذف.
   */
  async list<T>(prefix: string) {
    const range = () => IDBKeyRange.bound(prefix, prefix + '\uffff')
    const held = new Map<string, T>()
    for (const [key, value] of memory) if (key.startsWith(prefix)) held.set(key, value as T)
    try {
      let keys: IDBRequest<IDBValidKey[]> | undefined
      const values = await run<T[]>('readonly', (s) => {
        keys = s.getAllKeys(range())
        return s.getAll(range())
      })
      const disk = new Map<string, T>()
      values?.forEach((value, i) => disk.set(String(keys!.result[i]), value))
      return { disk, held }
    } catch {
      return null
    }
  },
  /**
   * يعدّل مفتاحًا موجودًا في معاملة واحدة: لا يكتب فوق تعديل تبويب آخر، ولا يعيد ما حذفه.
   * ما تعذرت كتابته يبقى معدلًا في ذاكرة الصفحة.
   */
  async change<T>(key: string, edit: (value: T) => T) {
    let next: T | undefined
    let gone = false
    const saved = await run('readwrite', (s) => {
      const found = s.get(key)
      found.onsuccess = () => {
        if (found.result === undefined) return void (gone = true)
        next = edit((memory.has(key) ? memory.get(key) : found.result) as T)
        s.put(next, key)
      }
      return found
    })
      .then(async () => !!(await open()))
      .catch(() => false)
    if (saved || gone) memory.delete(key)
    else {
      const current = next ?? (memory.has(key) ? edit(memory.get(key) as T) : undefined)
      if (current !== undefined) memory.set(key, current)
    }
  },
  async del(key: string) {
    memory.delete(key)
    await run('readwrite', (s) => s.delete(key)).catch(() => undefined)
  },
  async clear() {
    memory.clear()
    await run('readwrite', (s) => s.clear()).catch(() => undefined)
  },
}

/** تخزين محلي على الجهاز: IndexedDB، مع بديل في الذاكرة إذا منعه المتصفح أو امتلأ. */
import { simulatorLeftovers } from './upgrade'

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
          () => resolve(db),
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

function dropSimulator(db: IDBDatabase) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite')
    const store = tx.objectStore('kv')
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
    const all = store.getAllKeys()
    all.onsuccess = () => {
      const entries = new Map<string, unknown>(all.result.map((key) => [String(key), undefined]))
      const clean = () => {
        const { remove, put } = simulatorLeftovers(entries)
        for (const key of remove) store.delete(key)
        for (const [key, value] of put) store.put(value, key)
      }
      // محتوى المرفقات لا يلزم للقرار، فلا يُحمَّل عند كل فتح.
      const wanted = [...entries.keys()].filter((key) => /^(owner|outbox|draft)/.test(key))
      let left = wanted.length
      if (!left) return clean()
      for (const key of wanted) {
        const request = store.get(key)
        request.onsuccess = () => {
          entries.set(key, request.result)
          if (!--left) clean()
        }
      }
    }
  })
}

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
  async del(key: string) {
    memory.delete(key)
    await run('readwrite', (s) => s.delete(key)).catch(() => undefined)
  },
  async clear() {
    memory.clear()
    await run('readwrite', (s) => s.clear()).catch(() => undefined)
  },
}

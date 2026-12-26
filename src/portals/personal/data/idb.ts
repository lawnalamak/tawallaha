/** تخزين محلي على الجهاز: IndexedDB، مع بديل في الذاكرة إذا منعه المتصفح أو امتلأ. */
const memory = new Map<string, unknown>()
let opening: Promise<IDBDatabase | null> | undefined

function open() {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open('tawallaha-personal', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('kv')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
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

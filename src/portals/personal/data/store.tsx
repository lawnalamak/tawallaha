import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Command, CommandInput, Message, Snapshot } from '../../../../shared/contracts/personal'
import { GatewayError, type Gateway } from './gateway'
import { idb } from './idb'

type Queued = Extract<Command, { type: 'message.send' }> & { at: string; failed?: boolean }

export type SendResult = 'ok' | 'queued' | 'network' | 'rejected'

type Store = {
  gateway: Gateway
  data: Snapshot | null
  /** رسائل الخادم ثم الرسائل المنتظرة على الجهاز. */
  messages: Message[]
  online: boolean
  /** 'auth': لا توجد جلسة بعد، فيلزم ربط الرقم. */
  loadError: false | 'network' | 'auth'
  send(command: CommandInput): Promise<SendResult>
  apply(snapshot: Snapshot): void
  reload(): Promise<void>
  retry(id: string): Promise<void>
  discard(id: string): Promise<void>
  wipe(): Promise<void>
}

const Context = createContext<Store | null>(null)
export function useStore() {
  const store = useContext(Context)
  if (!store) throw new Error('StoreProvider missing')
  return store
}

export function StoreProvider({ gateway, children }: { gateway: Gateway; children: ReactNode }) {
  const [data, setData] = useState<Snapshot | null>(null)
  const [queue, setQueue] = useState<Queued[]>([])
  const [online, setOnline] = useState(navigator.onLine)
  const [loadError, setLoadError] = useState<Store['loadError']>(false)
  const queueRef = useRef<Queued[]>([])
  const flushing = useRef(false)

  const apply = useCallback((next: Snapshot) => {
    setData((old) =>
      old && next.revision < old.revision && next.account?.id === old.account?.id ? old : next,
    )
  }, [])

  const persist = useCallback(async (next: Queued[]) => {
    queueRef.current = next
    setQueue(next)
    await idb.set('outbox', next)
  }, [])

  const reload = useCallback(async () => {
    try {
      apply(await gateway.load())
      setLoadError(false)
    } catch (error) {
      setLoadError(error instanceof GatewayError && error.kind === 'auth' ? 'auth' : 'network')
    }
  }, [gateway, apply])

  /** يرسل المنتظر بالترتيب. نفس المعرّف يعاد، فلا يتكرر الطلب. */
  const flush = useCallback(async () => {
    if (flushing.current || !navigator.onLine) return
    flushing.current = true
    try {
      for (;;) {
        const item = queueRef.current.find((q) => !q.failed)
        if (!item) break
        const { at: _, failed: __, ...command } = item
        try {
          apply(await gateway.send(command))
          await persist(queueRef.current.filter((q) => q.id !== item.id))
        } catch (error) {
          // انقطاع أو انتهاء جلسة: تبقى في الانتظار. الفشل النهائي للرفض فقط.
          if (error instanceof GatewayError && error.kind !== 'rejected') {
            if (error.kind === 'auth') setLoadError('auth')
            break
          }
          await persist(queueRef.current.map((q) => (q.id === item.id ? { ...q, failed: true } : q)))
        }
      }
    } finally {
      flushing.current = false
    }
  }, [gateway, apply, persist])

  useEffect(() => {
    let alive = true
    void idb.get<Queued[]>('outbox').then((saved) => {
      if (!alive || !saved) return
      // رسالة كُتبت أثناء التحميل لا تضيع.
      const merged = [...saved, ...queueRef.current.filter((q) => !saved.some((s) => s.id === q.id))]
      queueRef.current = merged
      setQueue(merged)
      void flush()
    })
    void reload()
    const up = () => {
      setOnline(true)
      void flush()
      void reload()
    }
    const down = () => setOnline(false)
    // تغييرات من تبويب آخر أو من الخادم تظهر عند العودة للتطبيق.
    const visible = () => document.visibilityState === 'visible' && up()
    addEventListener('online', up)
    addEventListener('offline', down)
    document.addEventListener('visibilitychange', visible)
    const poll =
      gateway.mode === 'server'
        ? window.setInterval(() => {
            if (document.visibilityState === 'visible' && navigator.onLine) {
              void flush()
              void reload()
            }
          }, 15_000)
        : 0
    return () => {
      alive = false
      clearInterval(poll)
      removeEventListener('online', up)
      removeEventListener('offline', down)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [gateway, reload, flush])

  // بعد ربط الرقم تُرسل الرسائل المنتظرة.
  useEffect(() => {
    if (!loadError) void flush()
  }, [loadError, flush])

  const send = useCallback(
    async (input: CommandInput): Promise<SendResult> => {
      const command = { ...input, id: crypto.randomUUID() } as Command
      if (command.type === 'message.send') {
        await persist([...queueRef.current, { ...command, at: new Date().toISOString() }])
        await flush()
        const left = queueRef.current.find((q) => q.id === command.id)
        return !left ? 'ok' : left.failed ? 'rejected' : 'queued'
      }
      // الموافقات والإلغاء وغيرها لا تُؤجَّل: تنفيذها لاحقًا قد يخالف نية المستخدم.
      if (!navigator.onLine) return 'network'
      try {
        apply(await gateway.send(command))
        return 'ok'
      } catch (error) {
        return error instanceof GatewayError && error.kind === 'network' ? 'network' : 'rejected'
      }
    },
    [gateway, apply, persist, flush],
  )

  const messages = useMemo<Message[]>(() => {
    const sent = data?.messages ?? []
    const ids = new Set(sent.map((m) => m.id))
    return [
      ...sent,
      ...queue
        .filter((q) => !ids.has(q.id))
        .map((q): Message => ({
          id: q.id,
          from: 'me',
          at: q.at,
          text: q.text,
          channel: 'app',
          requestId: q.requestId,
          replyTo: q.replyTo,
          attachments: q.attachments,
          cards: [],
          delivery: q.failed ? 'failed' : 'queued',
        })),
    ]
  }, [data, queue])

  const value: Store = {
    gateway,
    data,
    messages,
    online,
    loadError,
    send,
    apply,
    reload,
    async retry(id) {
      await persist(queueRef.current.map((q) => (q.id === id ? { ...q, failed: false } : q)))
      await flush()
    },
    async discard(id) {
      await persist(queueRef.current.filter((q) => q.id !== id))
    },
    async wipe() {
      queueRef.current = []
      setQueue([])
      setData(null)
      await idb.clear()
    },
  }
  return <Context.Provider value={value}>{children}</Context.Provider>
}

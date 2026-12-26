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
import { forgetDraft, setDraftOwner } from './draft'
import { GatewayError, type Gateway } from './gateway'
import { idb } from './idb'
import { nextToSend, owns, unclaimed, visible, type Queued } from './outbox'

export type SendResult = 'ok' | 'queued' | 'network' | 'rejected'

type Store = {
  gateway: Gateway
  data: Snapshot | null
  /** رسائل الخادم ثم الرسائل المنتظرة على الجهاز. */
  messages: Message[]
  online: boolean
  /** 'auth': لا توجد جلسة، فيلزم الدخول. */
  loadError: false | 'network' | 'auth'
  /** رسائل كُتبت دون جلسة وتنتظر قرار صاحب الحساب الحالي. */
  unclaimed: { id: string; text: string }[]
  claim(): Promise<void>
  dropUnclaimed(): Promise<void>
  /** onSaved: الرسالة كُتبت في صندوق الإرسال، ولو لم تصل الخادم بعد. */
  send(command: CommandInput, onSaved?: () => void): Promise<SendResult>
  apply(snapshot: Snapshot): void
  reload(): Promise<void>
  retry(id: string): Promise<void>
  discard(id: string): Promise<void>
  wipe(): Promise<void>
  /** رسالة وصلت الخادم ولم يصل ردها بعد. */
  awaiting: boolean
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
  const [identity, setIdentity] = useState<string | null>(null)
  const [verified, setVerified] = useState(false)
  const queueRef = useRef<Queued[]>([])
  const flushing = useRef(false)
  /** هوية آخر تحقق ناجح، وهل الجلسة صالحة الآن. */
  const identityRef = useRef<string | null>(null)
  const verifiedRef = useRef(false)
  const authLost = useRef(false)
  /** يزيد عند الخروج، فتُهمل ردود الحساب السابق المتأخرة. */
  const epoch = useRef(0)
  const loads = useRef(0)
  const hydrated = useRef<Promise<void> | null>(null)

  const persist = useCallback(async (next: Queued[]) => {
    queueRef.current = next
    await idb.set('outbox', next)
    // لا تُعرض «محفوظة» قبل أن تُكتب فعلًا؛ وإلا ضاعت بإغلاق التطبيق في تلك اللحظة.
    setQueue(queueRef.current)
  }, [])

  /** يقرأ صندوق الإرسال وآخر هوية مرة واحدة قبل أي كتابة. */
  const hydrate = useCallback(() => {
    hydrated.current ??= Promise.all([
      idb.get<Queued[]>('outbox'),
      idb.get<string | null>('owner'),
    ]).then(async ([saved = [], owner = null]) => {
      const merged = [...saved, ...queueRef.current.filter((q) => !saved.some((s) => s.id === q.id))]
      queueRef.current = merged
      setQueue(merged)
      identityRef.current = owner
      setIdentity(owner)
      await setDraftOwner(owner)
    })
    return hydrated.current
  }, [])

  const identify = useCallback((owner: string | null) => {
    if (owner === identityRef.current) return
    identityRef.current = owner
    setIdentity(owner)
    void idb.set('owner', owner)
    void setDraftOwner(owner)
  }, [])

  const setSession = useCallback((valid: boolean) => {
    verifiedRef.current = valid
    setVerified(valid)
  }, [])

  const loseSession = useCallback(() => {
    authLost.current = true
    setSession(false)
    setLoadError('auth')
    // لا تبقى بيانات الحساب معروضة بعد انتهاء جلسته.
    setData(null)
  }, [setSession])

  const apply = useCallback(
    (next: Snapshot) => {
      identify(next.account?.id ?? null)
      authLost.current = false
      setSession(true)
      setData((old) =>
        old && next.revision < old.revision && next.account?.id === old.account?.id ? old : next,
      )
    },
    [identify, setSession],
  )

  /** يرسل المنتظر لصاحب الجلسة بالترتيب. نفس المعرّف يعاد، فلا يتكرر الطلب. */
  const flush = useCallback(async () => {
    if (flushing.current || !navigator.onLine) return
    flushing.current = true
    const started = epoch.current
    try {
      for (;;) {
        const item = nextToSend(queueRef.current, identityRef.current, verifiedRef.current)
        if (!item) break
        const { at: _, failed: __, owner: ___, ...command } = item
        try {
          const next = await gateway.send(command, identityRef.current)
          if (started !== epoch.current) break
          apply(next)
          await persist(queueRef.current.filter((q) => q.id !== item.id))
        } catch (error) {
          // انقطاع أو انتهاء جلسة أو تبدل حساب: تبقى في الانتظار. الفشل النهائي للرفض فقط.
          if (error instanceof GatewayError && error.kind !== 'rejected') {
            if (error.kind === 'auth') loseSession()
            if (error.kind === 'identity') setSession(false)
            break
          }
          await persist(queueRef.current.map((q) => (q.id === item.id ? { ...q, failed: true } : q)))
        }
      }
    } finally {
      flushing.current = false
    }
  }, [gateway, apply, persist, loseSession, setSession])

  /** يتحقق من الجلسة أولًا ثم يرسل المنتظر. */
  const reload = useCallback(async () => {
    await hydrate()
    const ticket = ++loads.current
    const started = epoch.current
    const stale = () => ticket !== loads.current || started !== epoch.current
    try {
      const next = await gateway.load()
      if (stale()) return
      apply(next)
      setLoadError(false)
    } catch (error) {
      if (stale()) return
      if (error instanceof GatewayError && error.kind === 'auth') return loseSession()
      return setLoadError('network')
    }
    await flush()
  }, [gateway, apply, flush, hydrate, loseSession])

  useEffect(() => {
    void reload()
    const up = () => {
      setOnline(true)
      void reload()
    }
    const down = () => setOnline(false)
    // تغييرات من تبويب آخر أو من الخادم تظهر عند العودة للتطبيق.
    const visibility = () => document.visibilityState === 'visible' && up()
    addEventListener('online', up)
    addEventListener('offline', down)
    document.addEventListener('visibilitychange', visibility)
    const poll =
      gateway.mode === 'server'
        ? window.setInterval(() => {
            if (document.visibilityState === 'visible' && navigator.onLine) void reload()
          }, 15_000)
        : 0
    return () => {
      clearInterval(poll)
      removeEventListener('online', up)
      removeEventListener('offline', down)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [gateway, reload])

  const send = useCallback(
    async (input: CommandInput, onSaved?: () => void): Promise<SendResult> => {
      const command = { ...input, id: crypto.randomUUID() } as Command
      await hydrate()
      if (command.type === 'message.send') {
        // ما يُكتب بعد انتهاء الجلسة لا يُنسب لأي حساب حتى يؤكده صاحبه.
        const owner = authLost.current ? undefined : (identityRef.current ?? undefined)
        await persist([...queueRef.current, { ...command, owner, at: new Date().toISOString() }])
        onSaved?.()
        await flush()
        const left = queueRef.current.find((q) => q.id === command.id)
        return !left ? 'ok' : left.failed ? 'rejected' : 'queued'
      }
      // الموافقات والإلغاء وغيرها لا تُؤجَّل: تنفيذها لاحقًا قد يخالف نية المستخدم.
      if (!navigator.onLine) return 'network'
      const started = epoch.current
      try {
        const next = await gateway.send(command, identityRef.current)
        if (started === epoch.current) apply(next)
        return 'ok'
      } catch (error) {
        if (error instanceof GatewayError && error.kind === 'auth') loseSession()
        if (error instanceof GatewayError && error.kind === 'identity') void reload()
        return error instanceof GatewayError && error.kind === 'network' ? 'network' : 'rejected'
      }
    },
    [gateway, apply, persist, flush, hydrate, loseSession, reload],
  )

  const messages = useMemo<Message[]>(() => {
    const sent = data?.messages ?? []
    const ids = new Set(sent.map((m) => m.id))
    return [
      ...sent,
      ...visible(queue, identity, verified)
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
  }, [data, queue, identity, verified])

  async function drop(items: Queued[]) {
    const ids = new Set(items.map((q) => q.id))
    for (const item of items) for (const file of item.attachments) await idb.del('blob:' + file.id)
    await persist(queueRef.current.filter((q) => !ids.has(q.id)))
  }

  // الرد يُصنع على الخادم بعد استلام الرسالة، فنسأل عنه كل ثانيتين ما دام منتظرًا.
  const awaiting =
    gateway.mode === 'server' &&
    !!data?.messages.some(
      (m) =>
        m.from === 'me' &&
        m.delivery === 'sent' &&
        Date.now() - Date.parse(m.at) < 180_000 &&
        !data.messages.some((r) => r.from !== 'me' && r.replyTo === m.id),
    )
  useEffect(() => {
    if (!awaiting) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void reload()
    }, 2000)
    return () => clearInterval(timer)
  }, [awaiting, reload])

  const value: Store = {
    awaiting,
    gateway,
    data,
    messages,
    online,
    loadError,
    unclaimed: verified ? unclaimed(queue, identity) : [],
    async claim() {
      const owner = identityRef.current
      if (!owner || !verifiedRef.current) return
      await persist(queueRef.current.map((q) => (q.owner ? q : { ...q, owner })))
      await flush()
    },
    async dropUnclaimed() {
      await drop(unclaimed(queueRef.current, identityRef.current))
    },
    send,
    apply,
    reload,
    async retry(id) {
      await persist(queueRef.current.map((q) => (q.id === id ? { ...q, failed: false } : q)))
      await flush()
    },
    async discard(id) {
      await drop(queueRef.current.filter((q) => q.id === id))
    },
    /** يمسح من الجهاز ما يخص الحساب الحالي فقط؛ رسائل غيره تبقى له. */
    async wipe() {
      epoch.current++
      const owner = identityRef.current
      await drop(queueRef.current.filter((q) => owns(q, owner)))
      for (const message of data?.messages ?? [])
        for (const file of message.attachments) await idb.del('blob:' + file.id)
      await forgetDraft()
      setData(null)
      setSession(false)
      identify(null)
    },
  }
  return <Context.Provider value={value}>{children}</Context.Provider>
}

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

/** 'unsaved': تنتظر الإرسال في ذاكرة الصفحة فقط. */
export type SendResult = 'ok' | 'queued' | 'unsaved' | 'network' | 'rejected'

type Store = {
  gateway: Gateway
  data: Snapshot | null
  /** رسائل الخادم ثم الرسائل المنتظرة على الجهاز. */
  messages: Message[]
  /** معرفات منتظرة لم تُكتب على الجهاز (تخزين محظور أو ممتلئ): تضيع بإغلاق الصفحة. */
  unsaved: ReadonlySet<string>
  online: boolean
  /** 'auth': لا توجد جلسة، فيلزم الدخول. */
  loadError: false | 'network' | 'auth'
  /** رسائل حساب محفوظة على الجهاز ولا تُعرض حتى يؤكد الخادم أنه صاحب الجلسة. */
  held: false | 'saved' | 'unsaved'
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
  wipe(owner: string | null): Promise<void>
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
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set<string>())
  const unsavedRef = useRef(unsaved)
  /** ما هو مكتوب الآن في صندوق الإرسال على الجهاز. */
  const onDisk = useRef(new Set<string>())
  const writes = useRef(Promise.resolve())
  const flushing = useRef(false)
  /** آخر حساب على الجهاز، وهل أكده الخادم في هذه الصفحة وما زال صاحب الجلسة. */
  const identityRef = useRef<string | null>(null)
  const verifiedRef = useRef(false)
  /** ما كُتب في هذه الصفحة منذ فتحها أو منذ آخر فقد للجلسة. */
  const [typed, setTyped] = useState<ReadonlySet<string>>(new Set<string>())
  const reloadRef = useRef(async () => {})
  /** يزيد عند الخروج، فتُهمل ردود الحساب السابق المتأخرة. */
  const epoch = useRef(0)
  const loads = useRef(0)
  const hydrated = useRef<Promise<void> | null>(null)

  const persist = useCallback((next: Queued[]) => {
    queueRef.current = next
    // كتابة واحدة في كل مرة وبآخر قائمة، فلا تعود نسخة أقدم فوق أحدث.
    const write = async () => {
      const list = queueRef.current
      const files = list.flatMap((q) => q.attachments.map((a) => 'blob:' + a.id))
      for (const key of files) await idb.retry(key)
      let written = (await idb.set('outbox', list)) ? list : null
      if (!written) {
        // لا مساحة للجديد: نثبت ما كان محفوظًا بحاله الحالي.
        const kept = list.filter((q) => onDisk.current.has(q.id))
        if (await idb.set('outbox', kept)) written = kept
        else if ([...onDisk.current].some((id) => !list.some((q) => q.id === id))) {
          // نسخة قديمة فيها ما حُذف: نزيلها حتى لا يعود أو يُرسل لاحقًا.
          await idb.del('outbox')
          onDisk.current = new Set()
          if (await idb.set('outbox', kept)) written = kept
        }
      }
      if (written) onDisk.current = new Set(written.map((q) => q.id))
      const lost = queueRef.current.filter(
        (q) => !onDisk.current.has(q.id) || q.attachments.some((a) => idb.volatile('blob:' + a.id)),
      )
      unsavedRef.current = new Set(lost.map((q) => q.id))
      setUnsaved(unsavedRef.current)
      // لا تُعرض «محفوظة» قبل أن تُكتب فعلًا؛ وإلا ضاعت بإغلاق التطبيق في تلك اللحظة.
      setQueue(queueRef.current)
    }
    return (writes.current = writes.current.then(write, write))
  }, [])

  /** يقرأ صندوق الإرسال وآخر هوية مرة واحدة قبل أي كتابة. */
  const hydrate = useCallback(() => {
    hydrated.current ??= Promise.all([
      idb.get<Queued[]>('outbox'),
      idb.get<string | null>('owner'),
    ]).then(async ([saved = [], owner = null]) => {
      const merged = [...saved, ...queueRef.current.filter((q) => !saved.some((s) => s.id === q.id))]
      onDisk.current = new Set(saved.map((q) => q.id))
      queueRef.current = merged
      setQueue(merged)
      // للنسبة فقط: لا تُعرض رسائله ولا مسودته قبل أن يؤكده الخادم.
      identityRef.current = owner
      setIdentity(owner)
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

  /** آخر حساب لم يعد صاحب الجلسة (401 أو 409): لا يبقى منه شيء معروضًا، ولا يُنسب له جديد. */
  const loseIdentity = useCallback(() => {
    setSession(false)
    setData(null)
    setTyped(new Set())
    identify(null)
  }, [setSession, identify])

  const loseSession = useCallback(() => {
    loseIdentity()
    setLoadError('auth')
  }, [loseIdentity])

  const apply = useCallback(
    (next: Snapshot) => {
      const owner = next.account?.id ?? null
      identify(owner)
      void setDraftOwner(owner)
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
    let switched = false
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
          // وصلت مرفقاتها الخادم: لا تبقى منها نسخة خاصة على الجهاز.
          if (gateway.mode === 'server' && item.type === 'message.send')
            for (const file of item.attachments) await idb.del('blob:' + file.id)
        } catch (error) {
          // انقطاع أو انتهاء جلسة أو تبدل حساب: تبقى في الانتظار. الفشل النهائي للرفض فقط.
          if (error instanceof GatewayError && error.kind !== 'rejected') {
            if (error.kind === 'auth') loseSession()
            if (error.kind === 'identity') {
              loseIdentity()
              switched = true
            }
            break
          }
          await persist(queueRef.current.map((q) => (q.id === item.id ? { ...q, failed: true } : q)))
        }
      }
    } finally {
      flushing.current = false
    }
    // نعرف صاحب الجلسة الجديد حالًا.
    if (switched) void reloadRef.current()
  }, [gateway, apply, persist, loseSession, loseIdentity])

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
    // ربما توفرت مساحة منذ آخر محاولة.
    if (unsavedRef.current.size) await persist(queueRef.current)
  }, [gateway, apply, flush, hydrate, loseSession, persist])
  reloadRef.current = reload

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
        // بعد فقد الجلسة لا هوية، فلا يُنسب الجديد لحساب حتى يؤكده صاحبه.
        const owner = identityRef.current ?? undefined
        setTyped((ids) => new Set(ids).add(command.id))
        await persist([...queueRef.current, { ...command, owner, at: new Date().toISOString() }])
        onSaved?.()
        await flush()
        const left = queueRef.current.find((q) => q.id === command.id)
        if (!left) return 'ok'
        if (left.failed) return 'rejected'
        return unsavedRef.current.has(left.id) ? 'unsaved' : 'queued'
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
        if (error instanceof GatewayError && error.kind === 'identity') {
          loseIdentity()
          void reload()
        }
        return error instanceof GatewayError && error.kind === 'network' ? 'network' : 'rejected'
      }
    },
    [gateway, apply, persist, flush, hydrate, loseSession, loseIdentity, reload],
  )

  const messages = useMemo<Message[]>(() => {
    const sent = data?.messages ?? []
    const ids = new Set(sent.map((m) => m.id))
    return [
      ...sent,
      ...visible(queue, identity, verified, typed)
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
  }, [data, queue, identity, verified, typed])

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

  // المتصفح يسأل قبل الإغلاق أو التحديث ما دامت رسالة في الذاكرة وحدها، لأي حساب كانت.
  const atRisk = queue.some((q) => unsaved.has(q.id))
  useEffect(() => {
    if (!atRisk) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [atRisk])

  const hidden = !verified && loadError ? queue.filter((q) => q.owner && !typed.has(q.id)) : []

  const value: Store = {
    held: !hidden.length ? false : hidden.some((q) => unsaved.has(q.id)) ? 'unsaved' : 'saved',
    unsaved,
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
    /** يمسح من الجهاز ما يخص هذا الحساب وحده؛ رسائل غيره ومسودته تبقى له. */
    async wipe(owner) {
      epoch.current++
      // ما كتبه تبويب آخر بعد فتح هذه الصفحة لا يمحوه حفظنا.
      await writes.current
      const theirs = ((await idb.get<Queued[]>('outbox')) ?? []).filter(
        (q) => !owns(q, owner) && !queueRef.current.some((mine) => mine.id === q.id),
      )
      for (const item of theirs) onDisk.current.add(item.id)
      queueRef.current = [...queueRef.current, ...theirs]
      await drop(queueRef.current.filter((q) => owns(q, owner)))
      if ((data?.account?.id ?? null) === owner)
        for (const message of data?.messages ?? [])
          for (const file of message.attachments) await idb.del('blob:' + file.id)
      await forgetDraft(owner)
      if (identityRef.current !== owner && identityRef.current !== null) return
      setData(null)
      setSession(false)
      identify(null)
    },
  }
  return <Context.Provider value={value}>{children}</Context.Provider>
}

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
import { dropDraft, forgetDraft, retryFiles, setDraftAfter, setDraftOwner } from './draft'
import { GatewayError, type Gateway } from './gateway'
import { idb } from './idb'
import { outboxBox } from './box'
import { ENDED, nextToSend, owns, unclaimed, visible, type Queued } from './outbox'

/** 'unsaved': تنتظر الإرسال في ذاكرة الصفحة فقط. */
/** changed: العرض غير الذي رآه المستخدم. stale: تبدّل صاحب الشاشة قبل وصول الرد. */
export type SendResult = 'ok' | 'queued' | 'unsaved' | 'network' | 'rejected' | 'changed' | 'stale'

/** رسالة وصلت الخادم ولم يأتِ ردها بعد. */
export const unanswered = (m: Message, all: Message[]) =>
  m.from === 'me' &&
  m.delivery === 'sent' &&
  Date.now() - Date.parse(m.at) < 180_000 &&
  !all.some((r) => r.from !== 'me' && r.replyTo === m.id)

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
  const [box] = useState(outboxBox)
  /** يخبر التبويبات الأخرى أن الصندوق تغير. */
  const peers = useRef<BroadcastChannel | null>(null)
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
  const applied = useRef(0)
  const polling = useRef(false)
  const hydrated = useRef<Promise<void> | null>(null)

  /** عملية واحدة في كل مرة على صندوق الإرسال، ثم نعرض ما فيه. دون تغيير: قراءة فقط. */
  const commit = useCallback(
    (change?: () => Promise<unknown>) => {
      const run = async () => {
        await change?.()
        queueRef.current = (await box.read()) ?? queueRef.current
        unsavedRef.current = new Set(queueRef.current.filter(box.unsaved).map((q) => q.id))
        setUnsaved(unsavedRef.current)
        // لا تُعرض «محفوظة» قبل أن تُكتب فعلًا؛ وإلا ضاعت بإغلاق التطبيق في تلك اللحظة.
        setQueue(queueRef.current)
        if (change) peers.current?.postMessage('outbox')
      }
      return (writes.current = writes.current.then(run, run))
    },
    [box],
  )

  /** يقرأ صندوق الإرسال وآخر هوية مرة واحدة قبل أي كتابة. */
  const hydrate = useCallback(() => {
    hydrated.current ??= Promise.all([
      commit(),
      idb.get<string | null>('owner'),
      idb.get<string>(ENDED),
    ]).then(([, owner = null, ended = null]) => {
      // للنسبة فقط: لا تُعرض رسائله ولا مسودته قبل أن يؤكده الخادم.
      identityRef.current = owner
      setIdentity(owner)
      // وقبل التأكيد ما يُكتب يُنسب لصاحب الجهاز، فلا يأخذه من يدخل بعده.
      setDraftAfter(owner ?? ended)
    })
    return hydrated.current
  }, [commit])

  /** خرج هذا الحساب أو حُذف في تبويب آخر: لا يبقى هنا معروضًا، ولا يُكتب باسمه بعد المسح. */
  const forgetShown = useCallback((owner: string) => {
    dropDraft(owner)
    if (identityRef.current !== owner) return
    epoch.current++
    // دون identify: التبويب الذي خرج هو من يكتب على الجهاز، وهذا خروج لا انتهاء جلسة.
    identityRef.current = null
    setIdentity(null)
    verifiedRef.current = false
    setVerified(false)
    setData(null)
    setTyped(new Set())
    setLoadError('auth')
  }, [])

  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const channel = new BroadcastChannel('tawallaha-outbox')
    channel.onmessage = ({ data: said }) => {
      if (said?.wiped) forgetShown(said.wiped)
      void commit()
      // رسالة أُرسلت من تبويب آخر خرجت من الصندوق: لقطتنا أقدم منها، فنحدّثها وإلا اختفت.
      if (said === 'sent' && navigator.onLine) void reloadRef.current()
    }
    peers.current = channel
    return () => {
      peers.current = null
      channel.close()
    }
  }, [commit, forgetShown])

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
    epoch.current++
    const ended = identityRef.current
    if (ended) {
      // ما ينتظر رده باسمه لا يُعرض بعد الآن.
      void idb.set(ENDED, ended)
      setDraftAfter(ended)
    }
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
      if (identityRef.current !== owner) {
        epoch.current++
        if (identityRef.current !== null) setTyped(new Set())
      }
      identify(owner)
      void setDraftOwner(owner)
      // بعد نقل المسودة: من تأكد الآن هو صاحب الجهاز، فيعود الضيف ضيفًا.
      if (owner) {
        void idb.del(ENDED)
        setDraftAfter(null)
      }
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
        // قد يكون تبويب آخر أرسلها أو حذفها منذ آخر قراءة.
        await commit()
        if (started !== epoch.current) break
        const item = nextToSend(queueRef.current, identityRef.current, verifiedRef.current)
        if (!item) break
        const { at: _, failed: __, owner: ___, after: ____, guest: _____, ...command } = item
        try {
          const next = await gateway.send(command, identityRef.current)
          if (started !== epoch.current) break
          apply(next)
          // وصلت مرفقاتها الخادم: لا تبقى منها نسخة خاصة على الجهاز.
          // المحاكي يعرض مرفقات المرسلة من نسختها المحلية.
          await commit(() => box.remove(item, gateway.mode !== 'server'))
          peers.current?.postMessage('sent')
        } catch (error) {
          // فشل إرسال لحساب سابق لا يمس جلسة من بعده، وتبقى الرسالة لصاحبها.
          if (started !== epoch.current) break
          // انقطاع أو انتهاء جلسة أو تبدل حساب: تبقى في الانتظار. الفشل النهائي للرفض فقط.
          if (error instanceof GatewayError && error.kind !== 'rejected') {
            if (error.kind === 'auth') loseSession()
            if (error.kind === 'identity') {
              loseIdentity()
              switched = true
            }
            break
          }
          await commit(() => box.change(item.id, (q) => ({ ...q, failed: true })))
        }
      }
    } finally {
      flushing.current = false
    }
    // نعرف صاحب الجلسة الجديد حالًا.
    if (switched) void reloadRef.current()
  }, [gateway, apply, box, commit, loseSession, loseIdentity])

  /** يتحقق من الجلسة أولًا ثم يرسل المنتظر. */
  const reload = useCallback(async () => {
    await hydrate()
    const ticket = ++loads.current
    const started = epoch.current
    try {
      const next = await gateway.load()
      // الأقدم يُقبل ما لم يُطبَّق أحدث منه؛ وإلا حجب تتابعُ الطلبات على شبكة بطيئة كل تحديث.
      if (started !== epoch.current || ticket < applied.current) return
      applied.current = ticket
      apply(next)
      setLoadError(false)
    } catch (error) {
      // الفشل لا يُعتد به إلا من آخر طلب.
      if (started !== epoch.current || ticket !== loads.current) return
      if (error instanceof GatewayError && error.kind === 'auth') return loseSession()
      return setLoadError('network')
    }
    await flush()
    // ربما توفرت مساحة منذ آخر محاولة.
    if (unsavedRef.current.size) await commit()
    await retryFiles()
  }, [gateway, apply, flush, hydrate, loseSession, commit])
  reloadRef.current = reload

  // Slow snapshots must have a chance to finish before another timer supersedes them.
  const pollVisible = useCallback(async () => {
    if (polling.current || document.visibilityState !== 'visible' || !navigator.onLine) return
    polling.current = true
    try {
      await reload()
    } finally {
      polling.current = false
    }
  }, [reload])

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
    const poll = gateway.mode === 'server' ? window.setInterval(pollVisible, 15_000) : 0
    return () => {
      clearInterval(poll)
      removeEventListener('online', up)
      removeEventListener('offline', down)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [gateway, reload, pollVisible])

  const send = useCallback(
    async (input: CommandInput, onSaved?: () => void): Promise<SendResult> => {
      const command = { ...input, id: crypto.randomUUID() } as Command
      await hydrate()
      if (command.type === 'message.send') {
        // بعد فقد الجلسة لا هوية، فلا يُنسب الجديد لحساب حتى يؤكده صاحبه.
        const owner = identityRef.current ?? undefined
        // يُقرأ من الجهاز كل مرة: قد يكون تبويب آخر هو من عرف بانتهاء الجلسة.
        const after = owner ? undefined : await idb.get<string>(ENDED)
        setTyped((ids) => new Set(ids).add(command.id))
        const guest = owner ? undefined : true
        const at = new Date().toISOString()
        await commit(() => box.add({ ...command, owner, after, guest, at }))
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
        if (started !== epoch.current) return 'stale'
        apply(next)
        return 'ok'
      } catch (error) {
        // فشلُ أمرٍ لحساب سابق لا يمس جلسة من بعده.
        if (started !== epoch.current) return 'stale'
        if (error instanceof GatewayError && error.message === 'changed') {
          void reload()
          return 'changed'
        }
        if (error instanceof GatewayError && error.kind === 'auth') loseSession()
        if (error instanceof GatewayError && error.kind === 'identity') {
          loseIdentity()
          void reload()
        }
        return error instanceof GatewayError && error.kind === 'network' ? 'network' : 'rejected'
      }
    },
    [gateway, apply, box, commit, flush, hydrate, loseSession, loseIdentity, reload],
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

  const drop = (items: Queued[]) =>
    commit(async () => {
      for (const item of items) await box.remove(item)
    })

  // الرد يُصنع على الخادم بعد استلام الرسالة، فنسأل عنه كل ثانيتين ما دام منتظرًا.
  const awaiting =
    gateway.mode === 'server' && !!data?.messages.some((m) => unanswered(m, data.messages))
  useEffect(() => {
    if (!awaiting) return
    const timer = window.setInterval(pollVisible, 2000)
    return () => clearInterval(timer)
  }, [awaiting, pollVisible])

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

  const hidden =
    !verified && loadError ? queue.filter((q) => (q.owner || q.after) && !typed.has(q.id)) : []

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
      await commit(async () => {
        // ما نسبه تبويب آخر قبلنا يبقى لمن نُسب إليه.
        for (const item of unclaimed(queueRef.current, owner))
          await box.change(item.id, (q) => (q.owner ? q : { ...q, owner }))
      })
      await flush()
    },
    async dropUnclaimed() {
      await drop(unclaimed(queueRef.current, identityRef.current))
    },
    send,
    apply,
    reload,
    async retry(id) {
      await commit(() => box.change(id, (q) => ({ ...q, failed: false })))
      await flush()
    },
    async discard(id) {
      await drop(queueRef.current.filter((q) => q.id === id))
    },
    /** يمسح من الجهاز ما يخص هذا الحساب وحده؛ رسائل غيره ومسودته تبقى له. */
    async wipe(owner) {
      epoch.current++
      // قبل أي مسح: التبويبات الأخرى تترك الحساب فلا تعيد كتابة شيء له.
      if (owner) peers.current?.postMessage({ wiped: owner })
      // يشمل ما كتبه تبويب آخر لهذا الحساب.
      await commit()
      await drop(queueRef.current.filter((q) => owns(q, owner) || (!!owner && q.after === owner)))
      // خروج صريح: لا يبقى أثر لانتهاء جلسة سابقة لهذا الحساب.
      if ((await idb.get<string>(ENDED)) === owner) await idb.del(ENDED)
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

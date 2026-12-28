import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, STATUS_INFO, type ActionName, type ApiErrorCode, type RequestStatus, type MessageStatus, type Unavailable, type Stopped } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { useApp, useLoad, type Loaded } from '../lib/store.js'

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'mute'
export const Badge = ({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`badge ${tone}`}>
    <span aria-hidden>{tone === 'ok' ? '✓' : tone === 'bad' ? '✕' : tone === 'warn' ? '!' : '•'}</span> {children}
  </span>
)

export function StatusBadge({ status }: { status: RequestStatus }) {
  const { lang } = useI18n()
  const tone: Tone = status === 'completed' ? 'ok' : status === 'stuck' ? 'bad' : status === 'needs_human' || status === 'awaiting_approval' ? 'warn' : status === 'cancelled' ? 'mute' : 'info'
  return <Badge tone={tone}>{STATUS_INFO[status][lang]}</Badge>
}

export const Card = ({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) => (
  <section className="card">
    {(title || aside) && (
      <header className="card-head">
        <h2>{title}</h2>
        {aside}
      </header>
    )}
    {children}
  </section>
)

export const Facts = ({ items }: { items: [ReactNode, ReactNode][] }) => (
  <dl className="facts">
    {items.map(([k, v], i) => (
      <div key={i}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
)

export function useErrorText() {
  const { L } = useI18n()
  return (code: ApiErrorCode) =>
    ({
      unauthenticated: L('انتهت الجلسة. سجّل الدخول من جديد', 'Your session ended. Sign in again'),
      bad_credentials: L('بيانات الدخول غير صحيحة', 'Wrong sign-in details'),
      bad_code: L('رمز التحقق غير صحيح', 'Wrong verification code'),
      bad_invite: L('الدعوة غير صالحة', 'Invalid invitation'),
      weak_password: L('كلمة المرور قصيرة', 'Password too short'),
      expired: L('انتهت المهلة', 'Expired'),
      locked: L('محاولات كثيرة. انتظر ثم حاول مجددًا', 'Too many attempts. Wait and try again'),
      forbidden: L('لا تملك صلاحية هذا الإجراء', 'You do not have permission'),
      mfa_required: L('يتطلب هذا الإجراء مصادقة متعددة العوامل', 'This action requires multi-factor verification'),
      not_found: L('السجل غير موجود', 'Record not found'),
      conflict: L('تغيّر السجل من مستخدم آخر. أغلق النافذة وراجع الحالة الجديدة', 'The record changed. Close and review the new state'),
      invalid: L('المدخلات أو حالة السجل لا تسمح بهذا الإجراء', 'The input or record state does not allow this'),
      unsafe_retry: L('إعادة المحاولة غير آمنة: قد تتكرر رسالة لم يتأكد وصولها، أو بلغ الحد', 'Unsafe retry: an unconfirmed message could be duplicated, or the limit was reached'),
      offline: L('انقطع الاتصال. أعد المحاولة بعد عودته', 'You are offline. Retry once reconnected'),
      server: L('خطأ في الخادم', 'Server error'),
      unavailable: L('مصدر البيانات غير متاح أو لا يغطي الفترة المطلوبة', 'The data source is unavailable or does not cover this period'),
      not_built: L('هذه الشاشة غير مبنية على الخادم بعد', 'This screen is not built on the server yet'),
      not_connected: L('هذه الشاشة غير متاحة: مصدرها غير مربوط', 'Not available: its source is not connected'),
      not_provided: L('المصدر لا يوفر هذا الحقل، فلا يمكن التصفية به', 'The source does not provide this field, so it cannot be filtered on'),
    })[code]
}

/** A few words for a link or menu entry that leads nowhere in this deployment. */
export function useShortReason() {
  const { L } = useI18n()
  return (why: Unavailable) => (why === 'not_built' ? L('غير مبنية بعد', 'Not built yet') : L('المصدر غير مربوط', 'Source not connected'))
}

/** Stands in for a screen, or a part of one, that the server says is not there. */
export function Closed({ why }: { why: Unavailable }) {
  const text = useErrorText()
  return <div className="empty" data-testid="unavailable">{text(why)}</div>
}

/** A control that is visible but leads nowhere, with the reason beside it. */
export const Off = ({ className = 'chip', reason, children }: { className?: string; reason: string; children: ReactNode }) => (
  <span className={`${className} off`} role="link" aria-disabled="true">{children} <small>{reason}</small></span>
)

/** A value the source did not give is unknown, never none or zero. */
export function Missing({ name }: { name: string }) {
  const { L } = useI18n()
  return <p className="muted" data-testid={`missing-${name}`}>{L('غير متوفر من المصدر', 'Not provided by the source')}</p>
}

/** `of` names the lists meant, where a screen shows several. */
export function Partial({ of }: { of?: string }) {
  const { L } = useI18n()
  return (
    <p className="callout" data-testid="partial">
      {L('قراءة جزئية: المعروض ما أمكن المصدر قراءته فقط، وليس كل السجلات.', 'Partial reading: these are only the records the source could read, not all of them.')}
      {of && ` (${of})`}
    </p>
  )
}

/** The source's events are being refused. Only the owner is given this; it names no record. */
export function ImportStopped({ stopped }: { stopped: Stopped }) {
  const { L, when } = useI18n()
  const offered = <bdi dir="ltr"><code>"producer": "{stopped.offered}"</code></bdi>
  // Three things the owner must not take for one another: a setting that is wrong, records that are another source's
  // while the settings are right, and a source that differs with no word of which is right.
  const kind = stopped.reason === 'pinned' ? L('المصدر المثبت مختلف.', 'Another source is pinned.')
    : stopped.reason === 'other' ? L('مصدر غير مصدر السجلات.', 'Not the source of these records.')
    : L('خطأ في الإعداد.', 'A setting is wrong.')
  const held = <bdi dir="ltr"><code>{stopped.held}</code></bdi>
  const why: Record<Stopped['reason'], { happened: ReactNode; remedy: ReactNode }> = {
    pinned: {
      happened: <>
        {L('الربط يطابق إعداد القارئ، لكن السجلات المحفوظة من مصدر آخر.', "The binding matches the reader's settings, but the records held came from another source.")}
        {stopped.held && <> {L('اسمه:', 'Its name:')} {held}</>}
      </>,
      remedy: L('تأكد أولًا أيّهما الصحيح. إن كان المحفوظ هو الصحيح فالغلط في الجديد من الإعداد: أعد اسمه أو هويته السابقة في props وفي ADMIN_SOURCE_NAME وانشر. وإن كان المحفوظ هو الخطأ فأضف إلى vars في إعداد القارئ ADMIN_INDEX_NAME باسم لم يُستعمل (مثل after-typo)، وافحصه بـ source-precheck، ثم انشر القارئ: يُفتح فهرس منفصل فارغ للمصدر المتوقع، والقديم يبقى كما هو. للرجوع احذف السطر وانشر. لا يُنقل شيء بين الفهرسين: ما سبق تسليمه إلى القديم لا يظهر في الجديد، فتبقى قراءته جزئية. لا يحدث أي تبديل تلقائيًا.',
        "First make sure which of the two is right. If the held one is, the new setting is the mistake: put the earlier name or identity back in props and in ADMIN_SOURCE_NAME, and deploy. If the held one is wrong, add ADMIN_INDEX_NAME with a name not used before (such as after-typo) to vars in the reader's settings, check it with source-precheck and deploy the reader: a separate, empty index is opened for the expected source, and the first one stays as it is. To go back, take the line out and deploy. Nothing is copied between the two: what was already delivered to the first is not in the new one, so it is read as a part. Nothing switches by itself."),
    },
    other: {
      happened: L('وصلت أحداث من مصدر بهوية غير هوية مصدر السجلات المحفوظة.', 'Events arrived from a source with another identity than the one the records came from.'),
      remedy: L('إن أُضيف سطر ADMIN_EVENTS إلى عامل آخر فأزل السطر منه. وإن تغيّرت قيمة props.source في عاملك فأعد قيمته السابقة، وكذلك مفتاح المنتج ADMIN_ID_KEY ورقم واتساب إن تغيّرا. وإن أُعيد منتج أقدم لا يرسل هويته فأعد الأحدث. وإن ظننت أن المحفوظ هو الخطأ فأعلن ADMIN_SOURCE_NAME في القارئ ليتبيّن ذلك قبل أي تغيير. لا يُقبل مصدر جديد تلقائيًا.',
        "If the ADMIN_EVENTS line was added to another Worker, take it out there. If your own Worker's props.source was changed, put the old value back, and the same for the producer's ADMIN_ID_KEY or WhatsApp number. If an older producer that does not send its identity was put back, deploy the newer one. If you think the held one is the wrong one, declare ADMIN_SOURCE_NAME on the reader to make that clear before changing anything. A new source is never accepted by itself."),
    },
    misnamed: {
      happened: L('وصلت أحداث من ربط اسمه غير الاسم المتوقع الذي يعلنه القارئ.', 'Events arrived over a binding whose name is not the one the reader expects.'),
      remedy: L('طابق props.source في سطر ADMIN_EVENTS مع ADMIN_SOURCE_NAME في إعداد القارئ حرفًا بحرف، وافحصه بـ source-precheck، ثم انشر الملف الخاطئ منهما. إن كان العامل المرسل لا ينبغي أن يغذي اللوحة فأزل السطر منه. ما رُفض يحتفظ به المنتج ويعيد إرساله.',
        "Make props.source on the ADMIN_EVENTS line and ADMIN_SOURCE_NAME in the reader's settings the same, letter for letter, check them with source-precheck, then deploy whichever was wrong. If the sending Worker should not feed the console, take the line out of it. The producer keeps what was refused and sends it again."),
    },
    unset: {
      happened: L('القارئ لا يعلن الاسم المتوقع لمصدره، وهو لازم في الوضع الصارم ومع الفهرس المنفصل.', 'The reader declares no expected name for its source, which the strict mode and a separate index both need.'),
      remedy: L('أضف ADMIN_SOURCE_NAME إلى vars في إعداد القارئ باسم المصدر الذي تقصده، وافحصه بـ source-precheck، ثم انشر القارئ. ما رُفض يحتفظ به المنتج ويعيد إرساله.',
        'Add ADMIN_SOURCE_NAME, the name of the source you mean, to vars in the reader\'s settings, check it with source-precheck, and deploy the reader. The producer keeps what was refused and sends it again.'),
    },
    undeclared: {
      happened: L('وصلت أحداث من ربط لا يعلن هوية مصدره.', 'Events arrived over a binding that declares no source identity.'),
      remedy: L('أضف props.source باسم خاص إلى سطر ADMIN_EVENTS في إعداد العامل المرسل، وافحصه بـ source-precheck قبل النشر. ما رُفض يحتفظ به المنتج ويعيد إرساله.',
        'Add props.source, a name of its own, to the ADMIN_EVENTS line of the sending Worker, and check it with source-precheck before deploying. The producer keeps what was refused and sends it again.'),
    },
    mismatch: {
      happened: L('وصلت أحداث من منتج هويته غير الهوية المعلنة في الربط.', 'Events arrived from a producer whose identity is not the one the binding declares.'),
      remedy: L('إن نُسخ سطر ADMIN_EVENTS إلى عامل آخر فأزله منه. وإن تغيّر مفتاح المنتج ADMIN_ID_KEY أو رقم واتساب فأعد القيمة السابقة. وإلا فصحّح props.producer في السطر. ما رُفض يحتفظ به المنتج.',
        "If the ADMIN_EVENTS line was copied to another Worker, take it out there. If the producer's ADMIN_ID_KEY or WhatsApp number was changed, put the old value back. Otherwise correct props.producer on that line. The producer keeps what was refused."),
    },
    missing: {
      happened: L('المنتج لا يرسل هوية مصدره، والقارئ في الوضع الصارم.', 'The producer does not send its source identity, and the reader is strict.'),
      remedy: L('حدّث المنتج ليرسل الحقل source مع الأحداث. وإن لم يتوفر التحديث فاجعل ADMIN_SOURCE_CHECK في القارئ optional. ما رُفض يحتفظ به المنتج ويعيد إرساله.',
        'Update the producer to send the source field with its events. Until then, set ADMIN_SOURCE_CHECK on the reader to optional. The producer keeps what was refused and sends it again.'),
    },
    unconfirmed: {
      happened: L('وصلت أحداث من منتج لم تُعلن هويته في الربط، والقارئ في الوضع الصارم.', 'Events arrived from a producer the binding does not declare, and the reader is strict.'),
      remedy: <>
        {L('تأكد أولًا أن العامل المرسل هو المنتج المقصود، ثم أضف هذا إلى props في سطر ADMIN_EVENTS وانشره:', 'First make sure the sending Worker is the producer you mean, then add this to props on its ADMIN_EVENTS line and deploy it:')}{' '}
        {stopped.offered && offered}{' '}
        {L('لا تُعتمد الهوية تلقائيًا، وما رُفض يحتفظ به المنتج.', 'The identity is never taken by itself, and the producer keeps what was refused.')}
      </>,
    },
  }
  return (
    <p className="callout" role="status" data-testid="stopped">
      <b>{L('الاستيراد متوقف.', 'Import is stopped.')} {kind}</b>{' '}
      {why[stopped.reason].happened}{' '}
      {L('لم يُستورد منها شيء ولم يُمسح شيء.', 'Nothing of them was imported, and nothing was removed.')}{' '}
      {L('آخر رفض', 'Last refused')}: {when(stopped.at)}
      <br />
      <b>{L('التصحيح:', 'To put it right:')}</b>{' '}
      {why[stopped.reason].remedy}
    </p>
  )
}

/**
 * Stays at the top of every page while the records are not known to come from the first index: the reader's settings put
 * them in a separate one, so its part of them is not taken for all of them, or nothing could say which index is read.
 * The server tells it to the owner alone, and there is nothing to close it with. It is also what notices that the
 * source changed, and has every other screen drop what the previous one gave.
 */
export function SourceNotice() {
  const { L } = useI18n()
  const { api, sourceChanged } = useApp()
  const { data, error, late } = useLoad(() => api.indexInUse(), [api], 10_000, { acrossSources: true })
  // Not being answered verifies nothing either. A name from an earlier answer is dropped with that answer.
  const said = error || data?.unverified ? 'unverified' : data && (data.separate ? `index:${data.separate}` : 'first')
  const last = useRef<string>(undefined)
  useEffect(() => {
    if (!said) return
    if (last.current && last.current !== said) sourceChanged()
    last.current = said
  }, [said, sourceChanged])
  // While an answer is being waited for, no earlier name stands; an earlier "could not be verified" does.
  if (said === 'unverified' || (late && !data && last.current === 'unverified'))
    return (
      <div className="index-banner" role="status" data-testid="unverified-source">
        <b>{L('تعذّر التحقق من مصدر السجلات.', 'The source of the records could not be verified.')}</b>{' '}
        {L('لا يُعرف الآن من أي فهرس تُقرأ، فلا تعتبر المعروض كل السجلات. تأكد أن القارئ يعمل وأنه منشور بإصدار اللوحة نفسه.', "It is not known now which index they are read from, so do not take what is shown for all of them. Check that the reader is running and deployed at the console's own version.")}
      </div>
    )
  if (late && !data)
    return (
      <div className="index-banner" role="status" data-testid="checking-source">
        {L('يجري التحقق من مصدر السجلات…', 'Checking the source of the records…')}
      </div>
    )
  if (!data?.separate) return null
  return (
    <div className="index-banner" role="status" data-testid="separate-index">
      <b>{L('فهرس منفصل مستعمل:', 'A separate index is in use:')}</b> <bdi dir="ltr"><code>{data.separate}</code></bdi>.{' '}
      {L('القراءة جزئية: المعروض من الطلبات والأفراد ما وصل هذا الفهرس فقط. السجلات السابقة لم تنتقل إليه، ولم تُمسح من الفهرس الأول.', 'The reading is partial: requests and people show only what reached this index. The earlier records were not moved to it, and were not removed from the first one.')}{' '}
      {L('للرجوع إلى الأول احذف ADMIN_INDEX_NAME من إعداد القارئ وانشره.', "To go back to the first, take ADMIN_INDEX_NAME out of the reader's settings and deploy it.")}
    </div>
  )
}

/** An empty part of the records is not an empty set of them. */
export function NothingRead() {
  const { L } = useI18n()
  return <>{L('لا شيء فيما قُرئ من المصدر؛ لا يعني ذلك أنه لا يوجد.', 'Nothing in what was read of the source; that does not mean there is none.')}</>
}

export function Gate<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  const { L } = useI18n()
  const text = useErrorText()
  const { refresh } = useApp()
  if (state.data !== undefined) return <>{children(state.data)}</>
  if (state.error)
    return (
      <div className="empty" role="alert">
        <p>{text(state.error.code)}</p>
        {state.error.code !== 'forbidden' && <button onClick={refresh}>{L('إعادة المحاولة', 'Retry')}</button>}
      </div>
    )
  return <div className="empty">{L('جارٍ التحميل…', 'Loading…')}</div>
}

export interface ActionSpec {
  action: ActionName
  targetId: string
  label: string
  expectedVersion?: number
  value?: string
  /** Dialog heading when the button label is only a symbol. */
  title?: string
  danger?: boolean
  /** Extra field whose content becomes the action value. */
  input?: { label: string; options?: { value: string; label: string }[] }
}

/** Every mutation goes through one confirmation dialog: reason required, one idempotency key per intent. */
export function ActionButton({ spec, onDone }: { spec: ActionSpec; onDone?: () => void }) {
  const { api, refresh } = useApp()
  const { L } = useI18n()
  const text = useErrorText()
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [value, setValue] = useState('')
  const [key, setKey] = useState('')
  const [version, setVersion] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiErrorCode>()

  useEffect(() => {
    if (open) ref.current?.showModal()
  }, [open])

  const start = () => {
    setReason('')
    setValue(spec.input?.options?.[0]?.value ?? '')
    // Kept for the life of the dialog, so retrying after a lost response cannot execute twice.
    setKey(crypto.randomUUID())
    setError(undefined)
    // The version the person was looking at when deciding; background refreshes must not move it.
    setVersion(spec.expectedVersion)
    setOpen(true)
  }
  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await api.act({ action: spec.action, targetId: spec.targetId, expectedVersion: version, value: spec.input ? value : spec.value, reason, idempotencyKey: key })
      setOpen(false)
      refresh()
      onDone?.()
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'server')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button className={spec.danger ? 'danger' : ''} onClick={start} aria-label={spec.title}>
        {spec.label}
      </button>
      {open && (
        <dialog ref={ref} onClose={() => setOpen(false)}>
          <h2>{spec.title ?? spec.label}</h2>
          <p className="muted">{spec.targetId}</p>
          {spec.input && (
            <label>
              {spec.input.label}
              {spec.input.options ? (
                <select value={value} onChange={(e) => setValue(e.target.value)}>
                  {spec.input.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input value={value} onChange={(e) => setValue(e.target.value)} />
              )}
            </label>
          )}
          <label>
            {L('السبب (يُسجَّل في سجل التدقيق)', 'Reason (recorded in the audit log)')}
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          </label>
          {error && (
            <p className="error" role="alert">
              {text(error)}
            </p>
          )}
          <div className="row end">
            <button onClick={() => setOpen(false)}>{L('إلغاء', 'Cancel')}</button>
            <button className={spec.danger ? 'danger solid' : 'primary'} disabled={busy || reason.trim().length < 5} onClick={submit}>
              {L('تأكيد', 'Confirm')}
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}

/** "Accepted" must never read like "delivered": the provider took it, the device has not confirmed. */
export function useMessageNames(): Record<MessageStatus, string> {
  const { L } = useI18n()
  return { accepted: L('مقبولة (لم تُرسل بعد)', 'Accepted'), sent: L('مرسلة (لم يتأكد وصولها)', 'Sent, unconfirmed'), delivered: L('وصلت للجهاز', 'Delivered'), read: L('مقروءة', 'Read'), failed: L('فاشلة', 'Failed'), received: L('واردة', 'Inbound') }
}

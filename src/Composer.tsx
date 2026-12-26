import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpLeft, ArrowLeft, MapPin, ShieldCheck, Sparkles, PencilLine } from 'lucide-react'
import { categories, type Draft, type Intake, type Provider } from '../shared/model'
import { api, services, ServiceIcon, type Write } from './common'

type Session = {
  text: string
  history?: string[]
  recipients?: string[]
  intake?: Intake
  editing?: boolean
}
const initial: Session = { text: '' }
function restore(): Session {
  try {
    return JSON.parse(sessionStorage.getItem('draft') || 'null') || initial
  } catch {
    return initial
  }
}
export function Composer({
  providers,
  busy,
  write,
}: {
  providers: Provider[]
  busy: boolean
  write: Write
}) {
  const [session, update] = useState(restore)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const { text, intake, editing } = session
  const draft = intake?.draft || {}
  const eligible = providers.filter((p) => p.category === draft.category)
  const recipients = eligible
    .filter((p) => !session.recipients || session.recipients.includes(p.id))
    .map((p) => p.id)
  const patch = (changes: Partial<Draft>) =>
    update({
      ...session,
      recipients: changes.category ? undefined : session.recipients,
      intake: { ...intake!, draft: { ...draft, ...changes } },
    })
  useLayoutEffect(() => {
    sessionStorage.setItem('draft', JSON.stringify(session))
  }, [session])
  const reset = () => {
    update(initial)
    setError('')
  }
  async function understand() {
    if (!text.trim() || waiting) return
    setWaiting(true)
    setError('')
    try {
      const result = await api<Intake>('intake', { text, draft })
      update({
        text: '',
        history: result.danger ? [] : [...(session.history || []), text].slice(-6),
        intake: result,
        editing: !result.question && !result.danger,
      })
      if (result.question) requestAnimationFrame(() => input.current?.focus())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setWaiting(false)
    }
  }
  const original = session.history?.length ? (
    <div className="original">
      <small>كلامك الأصلي · خاص بك، راجع التفاصيل المستخرجة أدناه</small>
      {session.history.join('\n')}
    </div>
  ) : null
  if (editing)
    return (
      <form
        className="panel reviewForm"
        onSubmit={(e) => {
          e.preventDefault()
          if (recipients.length) void write({ draft, recipients })
        }}
      >
        <div className="section row">
          <h1>راجع طلبك</h1>
          <button className="link" type="button" disabled={busy} onClick={reset}>
            البدء من جديد
          </button>
        </div>
        {original}
        <fieldset disabled={busy} className="fields">
          <label>
            نوع الخدمة
            <select
              value={draft.category || ''}
              required
              onChange={(e) =>
                patch({ category: e.target.value as Draft['category'], safe: undefined, details: '' })
              }
            >
              <option value="">اختر الخدمة</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {services[c].title}
                </option>
              ))}
            </select>
          </label>
          <label>
            الحي في الجبيل
            <input
              required
              maxLength={120}
              value={draft.area || ''}
              onChange={(e) => patch({ area: e.target.value })}
            />
          </label>
          <label className="full">
            التفاصيل التي يراها المزوّد
            <textarea
              required
              maxLength={2000}
              placeholder={
                draft.category === 'tow'
                  ? 'سطحة إلى الفناتير'
                  : draft.category === 'ac'
                    ? 'نوع المكيف والمشكلة'
                    : 'عدد النسخ ومواصفات الطباعة'
              }
              value={draft.details || ''}
              onChange={(e) => patch({ details: e.target.value })}
            />
          </label>
          <label>
            الوقت المطلوب
            <input
              required
              maxLength={120}
              value={draft.when || ''}
              onChange={(e) => patch({ when: e.target.value })}
            />
          </label>
          <label>
            ميزانيتك الخاصة بالريال <small>اختيارية ومخفية عن المزوّد</small>
            <input
              type="number"
              min="0"
              max="1000000"
              step="0.01"
              value={draft.budget ?? ''}
              onChange={(e) => patch({ budget: e.target.value ? Number(e.target.value) : undefined })}
            />
          </label>
          <label>
            تفضيل التواصل
            <select
              value={draft.contact || 'private'}
              onChange={(e) => patch({ contact: e.target.value as Draft['contact'] })}
            >
              <option value="private">داخل تولّاها فقط</option>
              <option value="messages">رسائل فقط</option>
              <option value="call">أفضّل مكالمة لاحقًا</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={!!draft.urgent}
              onChange={(e) => patch({ urgent: e.target.checked })}
            />
            أحتاج الخدمة بأقرب وقت
          </label>
          {draft.category === 'tow' && (
            <label className="check full">
              <input
                type="checkbox"
                required
                checked={!!draft.safe}
                onChange={(e) => patch({ safe: e.target.checked })}
              />
              أنا بمكان آمن والخدمة غير طارئة
            </label>
          )}
          <div className="notice full">
            <strong>مين يوصله طلبك في التجربة؟</strong>
            <div className="row recipients">
              {eligible.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={recipients.includes(p.id)}
                    onChange={(e) =>
                      update({
                        ...session,
                        recipients: e.target.checked
                          ? [...recipients, p.id]
                          : recipients.filter((id) => id !== p.id),
                      })
                    }
                  />
                  {p.name}
                </label>
              ))}
              {!recipients.length && <span>اختر مزوّدًا واحدًا على الأقل</span>}
            </div>
            <small>
              راجع الوصف ولا تكتب عنوانك الدقيق أو بيانات التواصل. ما راح يطلع شيء خارج التجربة.
            </small>
          </div>
          <button className="primary full" type="submit" disabled={!recipients.length}>
            {busy ? 'جارٍ الاعتماد…' : 'اعتمد وأرسل للمزوّدين'}
            <ArrowLeft size={18} />
          </button>
        </fieldset>
      </form>
    )
  if (intake?.danger)
    return (
      <div className="panel stack">
        <h2>سلامتك أولًا</h2>
        <p role="alert">{intake.danger}</p>
        <button className="secondary" onClick={reset}>
          إغلاق وبدء طلب جديد
        </button>
      </div>
    )
  return (
    <>
      <section className="hero">
        <div className="location row">
          <MapPin size={16} />
          الجبيل، السعودية
        </div>
        <h1>وش تبي نتولّاه عنك؟</h1>
        <p>قل وش تحتاج، وخلّنا نجمع لك العروض في مكان واحد.</p>
      </section>
      <form
        className="box"
        onSubmit={(e) => {
          e.preventDefault()
          void understand()
        }}
      >
        {original}
        {intake?.question && (
          <div aria-live="polite" className="notice">
            <small>{intake.summary}</small>
            <strong>{intake.question}</strong>
          </div>
        )}
        <textarea
          ref={input}
          maxLength={2000}
          value={text}
          aria-label="اكتب طلبك"
          placeholder={intake ? 'اكتب ردك هنا…' : 'مثلاً، أبي فني يصلّح مكيف المجلس اليوم بعد المغرب…'}
          onChange={(e) => update({ ...session, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void understand()
            }
          }}
          disabled={waiting}
        />
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <small className="grow row">
            <ShieldCheck size={18} />
            تراجع طلبك قبل الإرسال
          </small>
          <button className="primary" disabled={!text.trim() || waiting}>
            {waiting ? 'لحظة…' : 'متابعة'}
            <ArrowUpLeft size={20} />
          </button>
        </div>
      </form>
      {intake ? (
        <div className="row section">
          <button
            className="link"
            disabled={waiting}
            onClick={() => update({ ...session, editing: true })}
          >
            <PencilLine size={17} />
            إكمال يدوي
          </button>
          <button className="link" disabled={waiting} onClick={reset}>
            بدء طلب جديد
          </button>
        </div>
      ) : (
        <>
          <h2 className="row suggest">
            <Sparkles size={20} />
            ابدأ بمثال
          </h2>
          <div className="examples">
            {categories.map((c) => (
              <button
                key={c}
                className="panel row"
                disabled={waiting}
                onClick={() => {
                  update({ text: services[c].sample })
                  input.current?.focus()
                }}
              >
                <ServiceIcon category={c} />
                <span className="grow">
                  <strong>{services[c].title}</strong>
                  <small>{services[c].hint}</small>
                </span>
                <ArrowUpLeft size={19} />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}

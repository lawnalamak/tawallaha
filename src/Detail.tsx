import { useRef, useState } from 'react'
import { ArrowRight, CalendarClock, MapPin, History, UsersRound } from 'lucide-react'
import type { Job, Offer, Provider, Status } from '../shared/model'
import {
  active,
  closed,
  date,
  reference,
  ServiceIcon,
  services,
  stages,
  type Write,
  type Command,
} from './common'

const next: Record<Status, string> = {
  searching: 'الطلب متاح للمزوّدين. تقدر تجرّب أحد حساباتهم وتقدّم عرضًا الآن.',
  offers: 'راجع نوع السعر والموعد والشروط قبل اختيار العرض.',
  pending: 'وصل اختيارك للمزوّد. ينتظر الطلب تأكيد الموعد من طرفه.',
  confirmed: 'تأكّد الموعد. الخطوة التالية أن يبدأ المزوّد التنفيذ.',
  working: 'المزوّد ينفّذ الخدمة الآن.',
  review: 'المزوّد أنهى العمل. راجع النتيجة وأكّد الاستلام أو افتح اعتراضًا.',
  disputed: 'سجّلنا اعتراضك في لوحة التشغيل المحلية.',
  unavailable: 'ما توفّر مزوّد لهذا الطلب. تقدر تبدأ طلبًا بوقت مختلف.',
  completed: 'تم استلام الخدمة وإغلاق الطلب.',
  cancelled: 'أُلغي الطلب وتوقّف استقبال العروض.',
}
const kindLabel = (o: Offer) => (o.kind === 'total' ? 'السعر الكامل' : 'زيارة فقط، دون الإصلاح')
type Choice = { command: Command; title: string; note?: string }
type Props = {
  job: Job
  providers: Provider[]
  actor: string
  busy: boolean
  write: Write
  switchTo: (id: string) => void
}

export function Detail({ job: j, providers, actor, busy, write, switchTo }: Props) {
  const customer = actor === 'customer',
    ops = actor === 'ops',
    provider = !customer && !ops
  const { status, draft } = j
  const open = status === 'searching' || status === 'offers'
  const offers = j.offers.filter((o) => active(o) && (!j.selectedId || j.selectedId === o.id))
  const mine = offers.find((o) => o.providerId === actor)
  const available = providers.filter(
    (p) =>
      j.providers.includes(p.id) &&
      !j.declined.includes(p.id) &&
      (!j.selectedId || p.id === offers[0]?.providerId),
  )
  const [choice, setChoice] = useState<Choice>()
  const dialog = useRef<HTMLDialogElement>(null)
  function ask(command: Command, title: string, note?: string) {
    setChoice({ command, title, note })
    dialog.current?.showModal()
  }
  return (
    <>
      <a className="link back" href="#jobs">
        <ArrowRight size={17} />
        {customer ? 'طلباتي' : 'كل الطلبات'}
      </a>
      <div className="detail">
        <section className="stack">
          <article className="panel stack">
            <div className="row">
              <ServiceIcon category={draft.category!} />
              <h1 className="grow">{services[draft.category!].title}</h1>
              <span className={'badge ' + status}>
                {provider && status === 'review' ? 'بانتظار العميل' : stages[status]}
              </span>
            </div>
            <div>
              <small>
                طلب <bdi className="ref">{reference(j)}</bdi> · {date(j.createdAt)}
              </small>
              <strong>{draft.details}</strong>
            </div>
            <div className="facts row">
              <span>
                <MapPin />
                {draft.area}
              </span>
              <span>
                <CalendarClock />
                {draft.when}
              </span>
              {draft.urgent && <span>عاجل</span>}
              {draft.budget != null && <span>ميزانيتك الخاصة {draft.budget} ر.س</span>}
            </div>
            {customer && (
              <div className="notice" role="status">
                {next[status]}
              </div>
            )}
            {customer && ['review', 'working'].includes(status) && (
              <div className="row actions">
                {status === 'review' && (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() =>
                      ask({ action: 'complete' }, 'تأكيد استلام الخدمة', 'بعد التأكيد يُغلق الطلب.')
                    }
                  >
                    تأكيد الاستلام
                  </button>
                )}
                <button
                  disabled={busy}
                  className="danger"
                  onClick={() =>
                    ask(
                      { action: 'dispute' },
                      'فتح اعتراض',
                      'يتوقّف إغلاق الطلب ويظهر للفريق في لوحة التشغيل.',
                    )
                  }
                >
                  فتح اعتراض
                </button>
              </div>
            )}
            {provider && mine && (
              <>
                {status === 'pending' && (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() =>
                      ask({ action: 'confirm', offerId: mine.id }, 'تأكيد الموعد', mine.slot)
                    }
                  >
                    تأكيد الموعد
                  </button>
                )}
                {status === 'confirmed' && (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => write({ action: 'start', offerId: mine.id })}
                  >
                    بدء التنفيذ
                  </button>
                )}
                {status === 'working' && (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() =>
                      ask(
                        { action: 'finish', offerId: mine.id },
                        'إنهاء التنفيذ',
                        'سيُطلب من العميل مراجعة الخدمة.',
                      )
                    }
                  >
                    إنهاء التنفيذ
                  </button>
                )}
                {status === 'review' && <div className="notice">بانتظار اعتماد العميل</div>}
              </>
            )}
          </article>
          {provider && open && mine?.state !== 'active' && (
            <OfferForm
              {...{ busy, write }}
              revision={!!mine}
              decline={() => ask({ action: 'decline' }, 'الاعتذار عن الطلب', 'سيختفي الطلب من قائمتك.')}
            />
          )}
          {offers.length > 0 && (
            <>
              <h2>{provider ? 'عرضك' : j.selectedId ? 'العرض المختار' : 'العروض المتاحة'}</h2>
              {offers.map((o) => {
                const name = providers.find((p) => p.id === o.providerId)?.name
                return (
                  <article className="panel stack" key={o.id}>
                    <div className="row">
                      <h3 className="grow">{name}</h3>
                      <strong className="price">{o.price} ر.س</strong>
                    </div>
                    <div className="row facts">
                      <strong>{kindLabel(o)}</strong>
                      <span>
                        <CalendarClock />
                        {o.slot}
                      </span>
                    </div>
                    <p>{o.terms}</p>
                    {open && o.expiresAt && <small>صالح حتى {date(o.expiresAt)}</small>}
                    {o.state === 'negotiating' && open && <strong>بانتظار عرض محسّن</strong>}
                    {customer && open && o.state === 'active' && (
                      <div className="row actions">
                        <button
                          disabled={busy}
                          className="primary"
                          onClick={() =>
                            ask(
                              { action: 'select', offerId: o.id },
                              'تأكيد اختيار العرض',
                              [
                                name,
                                o.price + ' ر.س',
                                kindLabel(o),
                                o.slot,
                                o.terms,
                                'بانتظار تأكيد المزوّد بعد اختيارك.',
                              ].join(' · '),
                            )
                          }
                        >
                          اختيار العرض
                        </button>
                        <button
                          disabled={busy}
                          className="secondary"
                          onClick={() =>
                            ask(
                              { action: 'negotiate', offerId: o.id },
                              'طلب تحسين العرض',
                              'يتوقف اختيار هذا العرض حتى يرسل المزوّد عرضًا جديدًا.',
                            )
                          }
                        >
                          طلب تحسين
                        </button>
                      </div>
                    )}
                    {provider && (open || status === 'pending') && (
                      <button
                        disabled={busy}
                        className="danger"
                        onClick={() =>
                          ask(
                            { action: 'withdraw', offerId: o.id },
                            'سحب العرض',
                            'لن تستطيع تقديم عرض آخر لهذا الطلب.',
                          )
                        }
                      >
                        سحب العرض
                      </button>
                    )}
                  </article>
                )
              })}
            </>
          )}
        </section>
        <aside className="stack">
          {customer && !closed(j) && available.length > 0 && (
            <div className="panel stack sandbox">
              <h3 className="row">
                <UsersRound size={19} />
                جرّب دور المزوّد
              </h3>
              <small>اختر حسابًا للردّ، ثم ارجع للعميل لمتابعة التجربة.</small>
              {available.map((p) => (
                <button
                  type="button"
                  className="secondary"
                  key={p.id}
                  disabled={busy}
                  onClick={() => switchTo(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <section className="panel stack">
            <h3 className="row">
              <History size={18} />
              سجل الطلب
            </h3>
            {[...j.events].reverse().map((event, i) => (
              <div className="event" key={i}>
                {event.text}
                <small>{date(event.at)}</small>
              </div>
            ))}
          </section>
          {customer && (open || status === 'pending' || status === 'confirmed') && (
            <button
              disabled={busy}
              className="danger"
              onClick={() => ask({ action: 'cancel' }, 'إلغاء الطلب', 'سيتوقّف الطلب وكل عروضه.')}
            >
              إلغاء الطلب
            </button>
          )}
          {customer && closed(j) && (
            <a className="primary" href="#home">
              طلب جديد
            </a>
          )}
        </aside>
      </div>
      <dialog aria-labelledby="dialog-title" ref={dialog}>
        <div className="stack">
          <h2 id="dialog-title">{choice?.title}</h2>
          <p>{choice?.note}</p>
          <div className="row">
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                dialog.current?.close()
                if (choice) void write(choice.command)
              }}
            >
              تأكيد
            </button>
            <button className="secondary" onClick={() => dialog.current?.close()}>
              رجوع
            </button>
          </div>
        </div>
      </dialog>
    </>
  )
}

function OfferForm({
  revision,
  write,
  busy,
  decline,
}: {
  revision: boolean
  write: Write
  busy: boolean
  decline: () => void
}) {
  return (
    <form
      className="panel stack"
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        void write({
          action: 'offer',
          price: Number(data.get('price')),
          kind: data.get('kind') as Offer['kind'],
          slot: String(data.get('slot')),
          terms: String(data.get('terms')),
        })
      }}
    >
      <h2>{revision ? 'تعديل العرض بطلب العميل' : 'قدّم عرضك'}</h2>
      <fieldset className="fields" disabled={busy}>
        <label>
          نوع السعر
          <select name="kind">
            <option value="total">السعر الكامل</option>
            <option value="visit">زيارة فقط</option>
          </select>
        </label>
        <label>
          المبلغ بالريال
          <input type="number" min="0.01" step="0.01" max="1000000" required name="price" />
        </label>
        <label className="full">
          الموعد المتاح
          <input name="slot" maxLength={120} required />
        </label>
        <label className="full">
          ما يشمله السعر والاستثناءات
          <textarea name="terms" maxLength={500} required />
        </label>
        <button className="primary" type="submit">
          إرسال العرض
        </button>
        {!revision && (
          <button className="secondary" type="button" onClick={decline}>
            اعتذار
          </button>
        )}
      </fieldset>
    </form>
  )
}

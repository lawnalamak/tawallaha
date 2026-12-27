import { useState } from 'react'
import { Bookmark, BookmarkCheck, MessageCircle, Share2 } from 'lucide-react'
import { useStore } from '../data/store'
import { shareText } from '../lib/device'
import { latinDigits } from '../lib/format'
import { go } from '../lib/router'
import { Quotes } from './Quotes'
import { useAct } from '../ui/actions'
import {
  AppointmentCard,
  ApprovalCard,
  nextStep,
  OffersSummary,
  ResultCard,
  Simulate,
} from '../ui/cards'
import { Confirm, Empty, Page, Sheet, Status } from '../ui/common'
import { setDraft } from '../data/draft'
import { usePrefs } from '../ui/prefs'

export const WHATSAPP_NUMBER = '966530999475'

export function RequestDetail({ id }: { id: string }) {
  const { t, fmt, toast } = usePrefs()
  const { data } = useStore()
  const act = useAct()
  const [sheet, setSheet] = useState<'edit' | 'cancel' | 'budget' | null>(null)
  const [value, setValue] = useState('')
  const request = data?.requests.find((r) => r.id === id)
  if (!data)
    return (
      <Page title="" back="/requests">
        {null}
      </Page>
    )
  if (!request)
    return (
      <Page title={t('navRequests')} back="/requests">
        <Empty>{t('notFound')}</Empty>
      </Page>
    )

  const closed = request.status === 'completed' || request.status === 'cancelled'
  const approvals = data.approvals.filter((a) => a.requestId === id && a.state === 'pending')
  const results = data.results.filter((r) => r.requestId === id)
  const appointments = data.appointments.filter((a) => a.requestId === id)
  const hasOffers = data.offers.some((o) => o.requestId === id)

  const continueChat = () => {
    setDraft((d) => ({ ...d, requestId: id, replyTo: undefined }))
    go('/chat')
  }
  /** نشارك العنوان العام والحالة فقط: لا وصف ولا أسعار ولا مزود ولا رقم. */
  const share = () =>
    void shareText(
      `${t('appName')}: ${t(`st_${request.status}`)}\n${t('tagline')}\nhttps://tawallaha.com`,
    ).then((r) => r === 'copied' && toast('copied'))

  return (
    <Page
      title={request.ref}
      back="/requests"
      actions={
        <>
          <button
            className="icon"
            aria-pressed={request.saved}
            aria-label={t(request.saved ? 'unsaveRequest' : 'saveRequest')}
            onClick={() => void act({ type: 'request.save', requestId: id, saved: !request.saved })}
          >
            {request.saved ? <BookmarkCheck size={21} /> : <Bookmark size={21} />}
          </button>
          <button className="icon" aria-label={t('shareResult')} onClick={share}>
            <Share2 size={20} />
          </button>
        </>
      }
    >
      <div className="detail-head">
        <h2 dir="auto">{request.title}</h2>
        <Status status={request.status} />
        {request.detail !== request.title && <p dir="auto">{request.detail}</p>}
        <p className="next">
          {t('nextStep')}:{' '}
          {t(
            nextStep(
              request,
              approvals.length > 0,
              appointments.some((a) => a.state === 'confirmed'),
            ),
          )}
        </p>
        <div className="row">
          <button className="button" onClick={continueChat}>
            <MessageCircle size={18} /> {t('continueChat')}
          </button>
          <a
            className="button quiet"
            href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(request.ref + ' ' + request.title)}`}
            target="_blank"
            rel="noreferrer noopener"
          >
            {t('openInWhatsApp')}
          </a>
        </div>
      </div>

      {!closed &&
        ['received', 'searching', 'problem', 'contacting', 'offers'].includes(request.status) && (
          <Quotes key={id} request={request} />
        )}
      {approvals.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      {appointments.map((a) => (
        <AppointmentCard key={a.id} appointment={a} />
      ))}
      {hasOffers && (
        <>
          <h3 className="section">{t('offers')}</h3>
          <OffersSummary requestId={id} />
        </>
      )}
      {results.length > 0 && (
        <>
          <h3 className="section">{t('results')}</h3>
          {results.map((r) => (
            <ResultCard key={r.id} result={r} />
          ))}
        </>
      )}

      <h3 className="section">{t('journey')}</h3>
      <ol className="timeline">
        {request.events.map((event) => (
          <li key={event.id} className={'ev-' + event.type}>
            <b>{t(`ev_${event.type}`)}</b>
            {event.note && <span dir="auto">{event.note}</span>}
            <time dateTime={event.at}>{fmt.dateTime(event.at)}</time>
          </li>
        ))}
      </ol>

      <Simulate requestId={id} />

      {!closed && (
        <div className="manage">
          <button
            className="link"
            onClick={() => {
              setValue(request.detail)
              setSheet('edit')
            }}
          >
            {t('editRequest')}
          </button>
          <button
            className="link"
            onClick={() => {
              setValue(request.budget ? String(request.budget) : '')
              setSheet('budget')
            }}
          >
            {request.budget
              ? `${t('budget')}: ${fmt.money(request.budget, request.currency)}`
              : t('setBudget')}
          </button>
          <button
            className="link"
            onClick={() =>
              void act({ type: 'request.alternatives', requestId: id }).then((ok) => ok && go('/chat'))
            }
          >
            {t('alternatives')}
          </button>
          <button
            className="link"
            onClick={() =>
              void act({
                type: request.status === 'paused' ? 'request.resume' : 'request.pause',
                requestId: id,
              })
            }
          >
            {t(request.status === 'paused' ? 'resume' : 'pause')}
          </button>
          <button className="link danger" onClick={() => setSheet('cancel')}>
            {t('cancelRequest')}
          </button>
        </div>
      )}

      {sheet === 'cancel' && (
        <Confirm
          title={t('cancelRequest')}
          text={t('cancelConfirm', { ref: request.ref })}
          yes={t('cancelRequest')}
          no={t('keepRequest')}
          onYes={() => void act({ type: 'request.cancel', requestId: id })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'edit' && (
        <Sheet title={t('editRequest')} onClose={() => setSheet(null)}>
          <label className="field">
            {t('editWarning')}
            <textarea
              dir="auto"
              rows={5}
              maxLength={4000}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <button
            className="button"
            disabled={!value.trim()}
            onClick={() =>
              void act({ type: 'request.edit', requestId: id, detail: value.trim() }).then(
                (ok) => ok && setSheet(null),
              )
            }
          >
            {t('save')}
          </button>
        </Sheet>
      )}
      {sheet === 'budget' && (
        <Sheet title={t('budget')} onClose={() => setSheet(null)}>
          <label className="field">
            {t('budgetPrivate')}
            <input
              inputMode="decimal"
              dir="ltr"
              value={value}
              onChange={(e) => setValue(latinDigits(e.target.value))}
            />
          </label>
          <button
            className="button"
            disabled={!(Number(value) > 0)}
            onClick={() =>
              void act({ type: 'request.budget', requestId: id, budget: Number(value) }).then(
                (ok) => ok && setSheet(null),
              )
            }
          >
            {t('save')}
          </button>
        </Sheet>
      )}
    </Page>
  )
}

import { useState } from 'react'
import { CalendarPlus, ExternalLink, Star } from 'lucide-react'
import type {
  Appointment,
  Approval,
  Attachment,
  Offer,
  Request,
  Result,
} from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import type { DemoGateway } from '../data/demo'
import { download } from '../lib/device'
import { offerTotal, safeUrl } from '../lib/format'
import { calendarFile } from '../lib/ics'
import { go } from '../lib/router'
import { useAct } from './actions'
import { Status, useAttachmentUrl } from './common'
import { live, offerState, outdated, useExpiry } from './offers'
import { usePrefs } from './prefs'

export function ApprovalCard({ approval, showTitle }: { approval: Approval; showTitle?: boolean }) {
  const { t } = usePrefs()
  const { data } = useStore()
  const act = useAct()
  const [busy, setBusy] = useState(false)
  const request = data?.requests.find((r) => r.id === approval.requestId)
  const expired =
    approval.state === 'pending' && !!approval.expiresAt && Date.parse(approval.expiresAt) < Date.now()
  const offers = data?.offers ?? []
  useExpiry(offers)
  // تغيّر العرض: لا يُعرض نصها بسعره القديم، ولا يبقى إلا رفضها.
  const stale = approval.state === 'pending' && !expired && outdated(approval, offers)
  const decide = async (approve: boolean) => {
    setBusy(true)
    await act({ type: 'approval.decide', approvalId: approval.id, approve })
    setBusy(false)
  }
  return (
    <div className={'card approval' + (approval.state === 'pending' ? ' pending' : '')}>
      <h3>{showTitle && request ? request.title : t('approvalTitle')}</h3>
      {stale ? (
        <p role="alert">{t('offerChanged')}</p>
      ) : (
        <>
          <p dir="auto">{approval.summary}</p>
          {approval.shares.length > 0 && (
            <>
              <p className="shares">{t('approvalShares')}</p>
              <ul>
                {approval.shares.map((item, i) => (
                  <li key={i} dir="auto">
                    {item}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {approval.state === 'pending' && !expired ? (
        <div className="row">
          {!stale && (
            <button className="button small" disabled={busy} onClick={() => void decide(true)}>
              {t('approve')}
            </button>
          )}
          <button className="button small quiet" disabled={busy} onClick={() => void decide(false)}>
            {t('decline')}
          </button>
        </div>
      ) : (
        <p className="outcome">
          {t(expired ? 'expired' : (approval.state as 'approved' | 'declined' | 'expired'))}
        </p>
      )}
    </div>
  )
}

export function ResultCard({ result }: { result: Result }) {
  const { t, fmt } = usePrefs()
  const source = result.source.url ? safeUrl(result.source.url) : null
  return (
    <article className="card result">
      {result.images[0] && (
        <img src={result.images[0]} alt="" loading="lazy" referrerPolicy="no-referrer" />
      )}
      <p className={'origin origin-' + result.origin}>
        {t(result.origin === 'provider' ? 'fromProvider' : 'fromSearch')}
      </p>
      <h3 dir="auto">{result.title}</h3>
      {result.price !== undefined && <p className="price">{fmt.money(result.price, result.currency)}</p>}
      <ul className="facts">
        {result.location && <li>{result.location}</li>}
        {result.distanceKm !== undefined && <li>{t('km', { n: result.distanceKm })}</li>}
        {result.rating && (
          <li>
            <Star size={14} /> {t('ratingOf', { v: result.rating.value, n: result.rating.count })}
          </li>
        )}
        <li>
          {t(
            result.availability === 'unknown'
              ? 'availabilityUnknown'
              : (result.availability as 'available' | 'unavailable'),
          )}
        </li>
        {result.match && <li>{t(`match_${result.match.level}`)}</li>}
      </ul>
      {result.specs.length > 0 && (
        <dl className="specs">
          {result.specs.map((spec) => (
            <div key={spec.label}>
              <dt>{spec.label}</dt>
              <dd>{spec.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {result.match && result.match.reasons.length > 0 && (
        <p className="hint">{result.match.reasons.join('، ')}</p>
      )}
      {result.pros.length > 0 && (
        <p>
          <b>{t('pros')}:</b> {result.pros.join('، ')}
        </p>
      )}
      {result.cons.length > 0 && (
        <p>
          <b>{t('cons')}:</b> {result.cons.join('، ')}
        </p>
      )}
      <p className="source">
        {t('source')}:{' '}
        {source ? (
          <a href={source} target="_blank" rel="noreferrer noopener">
            {result.source.name} <ExternalLink size={13} />
          </a>
        ) : (
          result.source.name
        )}
        {result.updatedAt && <span> ({t('updatedOn', { date: fmt.day(result.updatedAt) })})</span>}
      </p>
    </article>
  )
}

/** حالة العرض بجانب اسمه متى لم يعد قائمًا، فلا يُقرأ سعره على أنه متاح. */
export function OfferState({ offer }: { offer: Offer }) {
  const { t } = usePrefs()
  const state = offerState(offer)
  if (state === 'active') return null
  return <small>{t(state === 'expired' ? 'offerExpired' : state)}</small>
}

export function OffersSummary({ requestId }: { requestId: string }) {
  const { t, fmt } = usePrefs()
  const { data } = useStore()
  const offers = data?.offers.filter((o) => o.requestId === requestId) ?? []
  useExpiry(offers)
  if (!offers.length) return null
  return (
    <div className="card offers-summary">
      <ul>
        {offers.map((offer) => (
          <li key={offer.id} className={'offer-' + offerState(offer)}>
            <span>
              <bdi>{offer.provider.name}</bdi>
              {offer.priceKind === 'visit' && <> · {t('visitOnly')}</>}
            </span>
            {offerState(offer) === 'withdrawn' || offerState(offer) === 'expired' ? (
              <b>{t(offerState(offer) === 'withdrawn' ? 'withdrawn' : 'offerExpired')}</b>
            ) : (
              <>
                <OfferState offer={offer} />
                <b>{fmt.money(offerTotal(offer), offer.currency)}</b>
              </>
            )}
          </li>
        ))}
      </ul>
      <button className="button small" onClick={() => go(`/requests/${requestId}/compare`)}>
        {t('seeOffers')}
      </button>
    </div>
  )
}

export function AppointmentCard({ appointment }: { appointment: Appointment }) {
  const { t, fmt } = usePrefs()
  return (
    <div className="card appointment">
      <h3 dir="auto">{appointment.title}</h3>
      <p className="when">{fmt.dateTime(appointment.start)}</p>
      <p className="outcome">{t(`ap_${appointment.state}`)}</p>
      {appointment.state !== 'cancelled' && appointment.state !== 'done' && (
        <button
          className="button small quiet"
          onClick={() =>
            download(
              'tawallaha-appointment.ics',
              calendarFile(appointment),
              'text/calendar;charset=utf-8',
            )
          }
        >
          <CalendarPlus size={16} /> {t('addToCalendar')}
        </button>
      )}
    </div>
  )
}

/** صورة من محادثة الطلب نفسه، من جهازك أو من خادمنا فقط. */
function Thumb({ item }: { item: Attachment }) {
  const url = useAttachmentUrl(item)
  if (!url?.startsWith('blob:') && !url?.startsWith('/api/personal/files/')) return null
  return <img className="request-thumb" src={url} alt="" loading="lazy" />
}

export function RequestRow({ request }: { request: Request }) {
  const { t, fmt } = usePrefs()
  const { data } = useStore()
  const offers =
    data?.offers.filter(
      (o) => o.requestId === request.id && ['active', 'negotiating', 'accepted'].includes(offerState(o)),
    ).length ?? 0
  const appointment = data?.appointments.find(
    (a) => a.requestId === request.id && !['cancelled', 'done'].includes(a.state),
  )
  const pending = data?.approvals.some((a) => a.requestId === request.id && a.state === 'pending')
  const image = data?.messages
    .filter((m) => m.requestId === request.id)
    .flatMap((m) => m.attachments)
    .find((a) => a.kind === 'image')
  // السعر المتفق عليه إن وُجد، وإلا أقل إجمالي قائم. سعر الزيارة وحده لا يُعرض سعرًا للطلب.
  const priced = data?.offers.filter((o) => o.requestId === request.id && o.priceKind === 'total') ?? []
  const agreed = priced.find((o) => offerState(o) === 'accepted')
  const current = priced.filter(live)
  const lowest =
    !agreed && current.length && current.every((o) => o.currency === current[0].currency)
      ? current.reduce((a, b) => (offerTotal(b) < offerTotal(a) ? b : a))
      : undefined
  const when = appointment?.start ?? agreed?.scheduledStart
  return (
    <a className="request-row" href={'#/requests/' + request.id}>
      <span className="request-head">
        {image && <Thumb item={image} />}
        <strong dir="auto">{request.title}</strong>
        <Status status={request.status} />
      </span>
      <span className="request-next">
        {t('nextStep')}: {t(nextStep(request, !!pending, !!appointment))}
      </span>
      <span className="request-meta">
        <span dir="ltr">{request.ref}</span>
        <span>{fmt.short(request.updatedAt)}</span>
        {offers > 0 && (
          <span>
            {offers === 1
              ? t('oneOffer')
              : offers === 2
                ? t('twoOffers')
                : t('offersCount', { n: offers })}
          </span>
        )}
        {agreed && <b>{fmt.money(offerTotal(agreed), agreed.currency)}</b>}
        {lowest && <b>{t('priceFrom', { v: fmt.money(offerTotal(lowest), lowest.currency) })}</b>}
        {when && <span>{fmt.dateTime(when)}</span>}
        <span className="follow">{t('follow')}</span>
      </span>
    </a>
  )
}

export function nextStep(request: Request, pendingApproval: boolean, appointment: boolean) {
  if (pendingApproval) return 'next_approval'
  if (request.status === 'paused') return 'next_paused'
  if (request.status === 'problem') return 'next_problem'
  if (request.status === 'completed' || request.status === 'cancelled') return 'next_none'
  if (request.status === 'offers') return 'next_offers'
  if (appointment) return 'next_appointment'
  return 'next_wait'
}

/** أزرار العرض التجريبي فقط؛ لا تظهر مع خادم حقيقي. */
export function Simulate({ requestId }: { requestId: string }) {
  const { t, toast } = usePrefs()
  const { gateway, apply, data } = useStore()
  const request = data?.requests.find((r) => r.id === requestId)
  if (
    !__SIMULATOR__ ||
    gateway.mode !== 'demo' ||
    !request ||
    ['completed', 'cancelled', 'paused'].includes(request.status)
  )
    return null
  const run = (step: 'next' | 'problem') =>
    void (gateway as DemoGateway)
      .simulate(requestId, step)
      .then(apply)
      .catch(() => toast('errGeneric'))
  return (
    <div className="simulate">
      <button className="button small quiet" onClick={() => run('next')}>
        {t('simulate')}
      </button>
      <button className="button small quiet" onClick={() => run('problem')}>
        {t('simulateProblem')}
      </button>
    </div>
  )
}

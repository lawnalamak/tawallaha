import { useEffect, useRef, useState } from 'react'
import {
  PartnerError,
  leftBy,
  keepSeen,
  offerMoved,
  type PartnerRequest,
  type RequestCommand,
} from '../../../../../shared/contracts/partner'
import { useApp, useData, useWorkspace, useWrite } from '../../app/context'
import { listPlace } from '../../app/listPlace'
import { href, navigate } from '../../app/router'
import { activeOffer, can, nextStep, offerTotal } from '../../domain/machine'
import { commandPermission } from '../../domain/permissions'
import { fill } from '../../i18n'
import { Button, Loaded, Notice, PageHead } from '../../ui/core'
import { FileList } from '../../ui/files'
import { Rail, StateBadge } from '../../ui/status'
import { NotAvailable } from '../NotAvailable'
import { CommandSheet, type SheetKind } from './sheets'
import { Holder } from '../tasks/Holder'
import { Unconfirmed, UnverifiedOffer, useOfferNow, useOfferSend } from './useOfferSend'

export function RequestDetail({ id }: { id: string }) {
  const { data, error, retry } = useData((g) => g.get(id), [id])
  if (error instanceof PartnerError && error.code === 'not_found') return <NotAvailable />
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(request) => <Detail request={request} recheck={retry} />}
    </Loaded>
  )
}

function Detail({ request: r, recheck }: { request: PartnerRequest; recheck: () => Promise<void> }) {
  const { t, f, gateway } = useApp()
  const { ws, employeeId } = useWorkspace()
  const listAddress = listPlace(`${ws.business.id}:${employeeId}`)?.hash ?? href('requests')
  const viewed = useRef(false)
  useEffect(() => {
    if (r.state !== 'new' || viewed.current) return
    viewed.current = true
    // Opening a new request marks it seen; a failure here is harmless and retried next visit.
    gateway.command(r.id, { type: 'view' }, `view-${r.id}`).catch(() => (viewed.current = false))
  }, [r.id, r.state, gateway])

  const offer = useOfferSend(r, recheck)

  return (
    <div className="page">
      <PageHead title={r.title} back={listAddress}>
        <bdi className="muted">{r.reference}</bdi>
        <StateBadge state={r.state} />
      </PageHead>
      <Rail request={r} />
      <Unconfirmed offer={offer} />
      <NextStep request={r} offer={offer} />
      <div className="columns">
        <div className="stack">
          <section className="panel stack tight">
            <h2>{t.detail.need}</h2>
            <p>{r.need}</p>
            <dl className="definitions">
              {r.area.city && (
                <>
                  <dt>{t.detail.area}</dt>
                  <dd>
                    {r.area.city}
                    {r.area.district && `، ${r.area.district}`}
                  </dd>
                </>
              )}
              {r.wantedAt && (
                <>
                  <dt>{t.detail.wanted}</dt>
                  <dd>{r.wantedAt}</dd>
                </>
              )}
              {r.details.map((d) => (
                <div key={d.label} style={{ display: 'contents' }}>
                  <dt>{d.label}</dt>
                  <dd>{d.value}</dd>
                </div>
              ))}
              {['new', 'open', 'offered', 'negotiating'].includes(r.state) && (
                <>
                  <dt>{t.detail.deadline}</dt>
                  <dd className="urgent-time">{f.relative(r.respondBy)}</dd>
                </>
              )}
            </dl>
            {/* A record with no history says nothing about files either. */}
            {(r.attachments.length > 0 || r.events.length > 0) && (
              <>
                <h3>{t.detail.attachments}</h3>
                {r.attachments.length ? (
                  <FileList files={r.attachments} />
                ) : (
                  <p className="muted small">{t.detail.noAttachments}</p>
                )}
              </>
            )}
          </section>
          <Offers request={r} />
          {r.proofs.length > 0 && (
            <section className="panel stack tight">
              <h2>{t.detail.proofs}</h2>
              <FileList files={r.proofs} />
            </section>
          )}
        </div>
        <div className="stack">
          <Holder request={r} />
          <section className="panel stack tight">
            <h2>{t.detail.privacyTitle}</h2>
            {r.contact || r.exactLocation ? (
              <dl className="definitions">
                {r.contact && (
                  <>
                    <dt>{t.detail.customerPhone}</dt>
                    <dd>
                      <a
                        className="ltr"
                        href={`https://wa.me/${r.contact.phone}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        +{r.contact.phone}
                      </a>
                    </dd>
                  </>
                )}
                {r.exactLocation && (
                  <>
                    <dt>{t.detail.exactLocation}</dt>
                    <dd>{r.exactLocation.label}</dd>
                  </>
                )}
              </dl>
            ) : (
              <p className="muted small">{t.detail.privacyHidden}</p>
            )}
          </section>
          {r.appointment && (
            <section className="panel stack tight">
              <h2>{t.detail.appointment}</h2>
              <p>{f.dateTime(r.appointment.startsAt)}</p>
              <p className="muted small">
                {t.detail.duration}: {r.appointment.durationMinutes} {t.common.minutes}
              </p>
              {r.appointment.proposedStartsAt && (
                <Notice tone="attention">
                  {t.detail.proposed}: {f.dateTime(r.appointment.proposedStartsAt)}
                </Notice>
              )}
            </section>
          )}
          {r.rating && (
            <section className="panel stack tight">
              <h2>{t.detail.rating}</h2>
              <p className="price" aria-label={`${r.rating.stars}/5`}>
                {'★'.repeat(r.rating.stars)}
                {'☆'.repeat(5 - r.rating.stars)}
              </p>
              <p>{r.rating.comment}</p>
            </section>
          )}
          {r.events.length > 0 && (
            <section className="panel stack">
              <h2>{t.detail.log}</h2>
              <ol className="timeline">
                {[...r.events].reverse().map((e) => (
                  <li key={e.id} data-by={e.by}>
                    <strong>{t.event[e.type]}</strong>
                    {e.text && <div className="small">{e.text}</div>}
                    <div className="muted small">{f.dateTime(e.at)}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function NextStep({
  request: r,
  offer,
}: {
  request: PartnerRequest
  offer: ReturnType<typeof useOfferSend>
}) {
  // An offer is still waiting for an answer: starting another could duplicate it.
  const unconfirmed = offer.pending !== null
  const { t, toast, gateway } = useApp()
  const { runs, team, role, employeeId, has } = useWorkspace()
  // With assignment on, a technician carries out only what was given to them.
  const theirs =
    role !== 'technician' ||
    !has('assign') ||
    Boolean(team?.items.some((i) => i.requestId === r.id && i.employeeId === employeeId))
  const { busy, write } = useWrite()
  // A withdrawal is of the offer the sheet showed, so the sheet keeps its mark.
  const [sheet, setSheet] = useState<{ kind: SheetKind; seen: string } | null>(null)
  const now = useOfferNow()
  const withdrawing = sheet?.kind === 'withdraw_offer'
  const moved = withdrawing && offerMoved(sheet.seen, r)
  // TA-21: the sheet stays, saying why, until the count it was opened under can be checked.
  const lost = withdrawing && offer.unverifiable(sheet.seen)
  useEffect(() => {
    setSheet((was) => (was ? { ...was, seen: keepSeen(was.seen, offer.mark) } : was))
  }, [offer.mark])
  useEffect(() => {
    if (!moved || busy) return
    setSheet(null)
    toast(`${t.error.offer_changed} ${now(r.offers)}`, true)
  }, [moved, busy])
  const step = nextStep(r.state)
  const allowed = (type: RequestCommand['type']) =>
    can(r, type) && runs(type) && (theirs || commandPermission(type) !== 'execution.write')
  const send = async (command: RequestCommand) => {
    const seen = command.type === 'withdraw_offer' ? sheet?.seen : undefined
    if (lost && command.type === 'withdraw_offer') return
    const done = await write(
      [r.id, command, seen],
      (key) => gateway.command(r.id, command, key, seen),
      t.action.done,
    )
    if (!done) return
    setSheet(null)
    // A resent withdrawal may be answered after a newer offer: say what stands.
    if (command.type === 'withdraw_offer' && !leftBy(done.offers, command))
      toast(`${t.error.offer_changed} ${now(done.offers)}`, true)
  }
  const offerLink = (label: string, primary: boolean) => (
    <Button variant={primary ? 'primary' : undefined} onClick={() => navigate(`requests/${r.id}/offer`)}>
      {label}
    </Button>
  )
  const open = (kind: SheetKind, variant?: 'primary' | 'ghost') =>
    allowed(kind) && (
      <Button key={kind} variant={variant} onClick={() => setSheet({ kind, seen: offer.mark })}>
        {t.action[kind]}
      </Button>
    )
  const direct = (type: 'confirm_appointment' | 'start') =>
    allowed(type) && (
      <Button variant="primary" busy={busy} onClick={() => send({ type })}>
        {t.action[type]}
      </Button>
    )

  const headline =
    'action' in step ? t.step[step.action] : 'wait' in step ? t.step[step.wait] : t.step[step.done]
  const asked = r.discountRequest && !r.discountRequest.answered ? r.discountRequest : null
  return (
    <section
      className={`panel stack tight ${'action' in step ? 'next' : ''}`}
      aria-labelledby="next-step"
    >
      <span className="muted small">{t.detail.next}</span>
      <h2 id="next-step">{headline}</h2>
      {asked && (
        <Notice tone="attention">
          {t.detail.discountAsk}
          {asked.message && `: ${asked.message}`}
        </Notice>
      )}
      <div className="row">
        {!unconfirmed && allowed('send_offer') && offerLink(t.action.send_offer, true)}
        {!unconfirmed &&
          allowed('revise_offer') &&
          offerLink(t.action.revise_offer, r.state === 'negotiating')}
        {direct('confirm_appointment')}
        {direct('start')}
        {open('report_done', 'primary')}
        {open('reply_complaint', 'primary')}
        {open('add_proof')}
        {open('add_note')}
        {gateway.mode === 'simulation' && open('ask_clarification')}
        {open('decline_discount')}
        {open('propose_reschedule')}
        {open('withdraw_offer', 'ghost')}
        {open('decline', 'ghost')}
        {open('decline_appointment', 'ghost')}
      </div>
      {sheet && (
        <CommandSheet
          kind={sheet.kind}
          standing={now(r.offers)}
          busy={busy}
          held={lost ? <UnverifiedOffer request={r} onRecheck={offer.recheck} /> : null}
          onClose={() => setSheet(null)}
          onSubmit={send}
        />
      )}
    </section>
  )
}

function Offers({ request: r }: { request: PartnerRequest }) {
  const { t, f } = useApp()
  if (!r.offers.length) return null
  const current = activeOffer(r)
  return (
    <section className="panel stack tight">
      <h2>{t.detail.offersTitle}</h2>
      <ul className="list">
        {[...r.offers].reverse().map((o) => (
          <li key={o.id} className={o === current ? '' : 'muted'}>
            <div className="row between">
              <span className="price">{f.money(offerTotal(o), o.currency)}</span>
              <span className="small">
                {fill(t.detail.revision, { n: o.revision })}{' '}
                {o.state === 'withdrawn' && `(${t.event.offer_withdrawn})`}
              </span>
            </div>
            <div className="small">
              {t.offer[o.kind]} · {o.startsAt ? f.dateTime(o.startsAt) : o.slot}
              {o.durationMinutes !== null && ` · ${o.durationMinutes} ${t.common.minutes}`}
            </div>
            {o.extras.map((x) => (
              <div key={x.label} className="small">
                {x.label}: {f.money(x.amount, o.currency)}
              </div>
            ))}
            {o.warranty && (
              <div className="small">
                {t.offer.warranty}: {o.warranty}
              </div>
            )}
            {o.terms && (
              <div className="small">
                {t.offer.terms}: {o.terms}
              </div>
            )}
            <FileList files={o.attachments} />
          </li>
        ))}
      </ul>
    </section>
  )
}

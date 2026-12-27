/** Sends an offer so that a dropped connection can never turn into a second one. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  leftBy,
  offerMark,
  type Offer,
  type PartnerRequest,
} from '../../../../../shared/contracts/partner'
import { errorText, useApp, useWorkspace } from '../../app/context'
import {
  clearPending,
  isUnsure,
  offerArrived,
  readPending,
  savePending,
  type OfferCommand,
  type PendingOffer,
} from '../../app/pending'
import { offerTotal } from '../../domain/machine'
import { href, navigate } from '../../app/router'
import { fill } from '../../i18n'
import { Button, Notice } from '../../ui/core'
import { StateBadge } from '../../ui/status'

export const draftKey = (businessId: string, requestId: string) =>
  `tawallaha.partner.draft.${businessId}.${requestId}`

/** The offer as the record has it now, in words. */
export function useOfferNow() {
  const { t, f } = useApp()
  return (offers: readonly Offer[]) => {
    const last = offers.at(-1)
    if (!last) return t.offer.now.none
    const kind =
      last.state === 'active' || last.state === 'accepted'
        ? 'active'
        : last.state === 'withdrawn' || last.state === 'expired'
          ? last.state
          : 'ended'
    return fill(t.offer.now[kind], { price: f.money(offerTotal(last), last.currency) })
  }
}

/** The offer moved under the screen: what stands now, before anything may be sent again. */
export function ChangedOffer({ request, children }: { request: PartnerRequest; children?: ReactNode }) {
  const { t } = useApp()
  const now = useOfferNow()
  return (
    <Notice tone="attention">
      <div className="stack tight">
        <span>{t.error.offer_changed}</span>
        <div>
          <StateBadge state={request.state} />
        </div>
        <strong>{now(request.offers)}</strong>
        {children}
      </div>
    </Notice>
  )
}

export function useOfferSend(request: PartnerRequest) {
  const { gateway, t, toast } = useApp()
  const { ws, employeeId } = useWorkspace()
  const owner = { businessId: ws.business.id, employeeId, requestId: request.id }
  const [pending, setPending] = useState(() => readPending(owner))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const arrived = pending !== null && offerArrived(request, pending.command)
  // The record has moved on and what is there is not this attempt: resending would write over it.
  const overtaken =
    !arrived &&
    pending?.seen !== undefined &&
    pending.seen !== offerMark(request.offers) &&
    !leftBy(request.offers, pending.command)
  const now = useOfferNow()

  function settle() {
    clearPending(owner)
    setPending(null)
  }
  function sent() {
    settle()
    try {
      localStorage.removeItem(draftKey(owner.businessId, owner.requestId))
    } catch {
      /* the draft is a convenience */
    }
    toast(t.offer.sent)
  }
  // The refreshed request already shows the offer: there is nothing left to resend.
  useEffect(() => {
    if (arrived) sent()
  }, [arrived])

  async function deliver(attempt: PendingOffer) {
    if (running.current) return false
    running.current = true
    setBusy(true)
    // Saved before sending, so closing or reloading the page mid-way keeps the same key.
    savePending(owner, attempt)
    try {
      const view = await gateway.command(request.id, attempt.command, attempt.key, attempt.seen)
      // An answer from an earlier write may show that the offer has been replaced or withdrawn since.
      if (leftBy(view.offers, attempt.command)) sent()
      else {
        settle()
        toast(`${t.error.offer_changed} ${now(view.offers)}`, true)
      }
      return true
    } catch (error) {
      if (isUnsure(error)) setPending(attempt)
      else settle()
      toast(errorText(t, error), true)
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return {
    pending: arrived ? null : pending,
    busy,
    overtaken,
    request,
    send: (command: OfferCommand, seen: string) => deliver({ key: crypto.randomUUID(), command, seen }),
    retry: () => (pending ? deliver(pending) : Promise.resolve(false)),
    discard: settle,
  }
}

export function Unconfirmed({
  offer,
  onSent,
}: {
  offer: ReturnType<typeof useOfferSend>
  onSent?: () => void
}) {
  const { t, f } = useApp()
  if (!offer.pending) return null
  const { offer: input } = offer.pending.command
  const path = `requests/${offer.request.id}/offer`
  return (
    <section className="panel stack tight next" aria-labelledby="unconfirmed">
      <h2 id="unconfirmed">{t.offer.unconfirmedTitle}</h2>
      {/* "Send it again" is no advice once something else is on the record. */}
      {!offer.overtaken && <p>{t.offer.unconfirmedBody}</p>}
      <p className="price">{f.money(offerTotal(input), input.currency)}</p>
      {offer.overtaken && !offer.busy ? (
        <ChangedOffer request={offer.request}>
          <div>
            <Button onClick={() => (offer.discard(), location.hash !== href(path) && navigate(path))}>
              {t.offer.review}
            </Button>
          </div>
        </ChangedOffer>
      ) : (
        <div className="row">
          <Button
            variant="primary"
            busy={offer.busy}
            onClick={async () => (await offer.retry()) && onSent?.()}
          >
            {t.offer.resend}
          </Button>
          <Button variant="ghost" onClick={offer.discard}>
            {t.offer.discardAttempt}
          </Button>
        </div>
      )}
    </section>
  )
}

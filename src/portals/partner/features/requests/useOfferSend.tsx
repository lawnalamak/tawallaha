/** Sends an offer so that a dropped connection can never turn into a second one. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  countLost,
  keepSeen,
  leftBy,
  offerMoved,
  PartnerError,
  type Offer,
  type PartnerRequest,
} from '../../../../../shared/contracts/partner'
import { errorText, useApp, useWorkspace } from '../../app/context'
import { heldSeen } from '../../app/counted'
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

const DRAFTS = 'tawallaha.partner.draft.'
/** A draft belongs to the person who wrote it, not to everyone in the business on this device. */
export const draftKey = (businessId: string, employeeId: string, requestId: string) =>
  `${DRAFTS}${businessId}.${employeeId}.${requestId}`

/** Signing out leaves nothing unsent behind on the device. */
export function forgetDrafts() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(DRAFTS)) localStorage.removeItem(key)
  } catch {
    /* nothing kept */
  }
}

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

/** TA-21: the record stopped giving the count the sender saw. Looking again is all there is to do. */
export function UnverifiedOffer({
  request,
  onRecheck,
}: {
  request: PartnerRequest
  onRecheck: () => Promise<void>
}) {
  const { t } = useApp()
  const now = useOfferNow()
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  return (
    <Notice tone="attention">
      <div className="stack tight">
        <span>{t.error.offer_unverified}</span>
        <div>
          <StateBadge state={request.state} />
        </div>
        <strong>{now(request.offers)}</strong>
        {checked && !checking && <span className="small">{t.offer.stillUnverified}</span>}
        <div>
          <Button
            busy={checking}
            onClick={async () => {
              setChecking(true)
              await onRecheck()
              // Still on screen after the read: the count did not come back.
              setChecked(true)
              setChecking(false)
            }}
          >
            {t.offer.recheck}
          </Button>
        </div>
      </div>
    </Notice>
  )
}

export function useOfferSend(request: PartnerRequest, recheck: () => Promise<void>) {
  const { gateway, t, toast } = useApp()
  const { ws, employeeId } = useWorkspace()
  const owner = { businessId: ws.business.id, employeeId, requestId: request.id }
  const [pending, setPending] = useState(() => readPending(owner))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const arrived = pending !== null && offerArrived(request, pending.command)
  /** What a write from this screen is made under. */
  const mark = heldSeen(owner.businessId, request)
  /** TA-21: whether a write made under `seen` could not be checked against the record. */
  const unverifiable = (seen: string | undefined) =>
    countLost(mark, request) || (seen !== undefined && countLost(seen, request))
  const lost = !arrived && pending !== null && unverifiable(pending.seen)
  // The record has moved on and what is there is not this attempt: resending would write over it.
  const overtaken =
    !arrived &&
    pending?.seen !== undefined &&
    offerMoved(pending.seen, request) &&
    !leftBy(request.offers, pending.command)
  const now = useOfferNow()

  function settle() {
    clearPending(owner)
    setPending(null)
  }
  function sent() {
    settle()
    try {
      localStorage.removeItem(draftKey(owner.businessId, owner.employeeId, owner.requestId))
    } catch {
      /* the draft is a convenience */
    }
    toast(t.offer.sent)
  }
  // The refreshed request already shows the offer: there is nothing left to resend.
  useEffect(() => {
    if (arrived) sent()
  }, [arrived])
  // An attempt made without a count, now shown with one, is held to it from here on.
  useEffect(() => {
    if (!pending?.seen || keepSeen(pending.seen, mark) === pending.seen) return
    const held = { ...pending, seen: keepSeen(pending.seen, mark) }
    savePending(owner, held)
    setPending(held)
  }, [pending, mark])

  async function deliver(attempt: PendingOffer) {
    if (running.current || unverifiable(attempt.seen)) return false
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
      // A resend that cannot be checked says nothing about the first attempt: its key is kept.
      const unchecked = error instanceof PartnerError && error.message === 'offer_unverified'
      if (isUnsure(error) || (unchecked && pending)) setPending(attempt)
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
    lost,
    mark,
    unverifiable,
    recheck,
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
      {!offer.overtaken && !offer.lost && <p>{t.offer.unconfirmedBody}</p>}
      <p className="price">{f.money(offerTotal(input), input.currency)}</p>
      {offer.lost && !offer.busy ? (
        <>
          <UnverifiedOffer request={offer.request} onRecheck={offer.recheck} />
          <div>
            <Button variant="ghost" onClick={offer.discard}>
              {t.offer.discardAttempt}
            </Button>
          </div>
        </>
      ) : offer.overtaken && !offer.busy ? (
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

/** Sends an offer so that a dropped connection can never turn into a second one. */
import { useEffect, useRef, useState } from 'react'
import type { PartnerRequest } from '../../../../../shared/contracts/partner'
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
import { Button } from '../../ui/core'

export const draftKey = (businessId: string, requestId: string) =>
  `tawallaha.partner.draft.${businessId}.${requestId}`

export function useOfferSend(request: PartnerRequest) {
  const { gateway, t, toast } = useApp()
  const { ws, employeeId } = useWorkspace()
  const owner = { businessId: ws.business.id, employeeId, requestId: request.id }
  const [pending, setPending] = useState(() => readPending(owner))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const arrived = pending !== null && offerArrived(request, pending.command)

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
      await gateway.command(request.id, attempt.command, attempt.key)
      sent()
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
    send: (command: OfferCommand) => deliver({ key: crypto.randomUUID(), command }),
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
  return (
    <section className="panel stack tight next" aria-labelledby="unconfirmed">
      <h2 id="unconfirmed">{t.offer.unconfirmedTitle}</h2>
      <p>{t.offer.unconfirmedBody}</p>
      <p className="price">{f.money(offerTotal(input), input.currency)}</p>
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
    </section>
  )
}

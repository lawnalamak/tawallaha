/** Lands an invitation link on its request, or says plainly why it cannot. */
import { useEffect, useState } from 'react'
import { PartnerError } from '../../../../shared/contracts/partner'
import { errorText, useApp } from '../app/context'
import { switchingAccount } from '../app/destination'
import { href, replace } from '../app/router'
import { Button, Empty, ErrorState, Skeleton } from '../ui/core'
import { forgetStored } from './EmailCode'

export function Invite({ code }: { code: string }) {
  const { t, gateway, toast } = useApp()
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    gateway.openInvite(code).then(
      ({ requestId }) => live && replace(`requests/${requestId}`),
      (e) => live && setError(e),
    )
    return () => void (live = false)
  }, [code, attempt, gateway])

  if (!error) return <Skeleton />
  const reason = error instanceof PartnerError ? error.code : 'network'
  const toRequests = (
    <a className="btn" href={href('requests')}>
      {t.invite.toRequests}
    </a>
  )
  if (reason === 'expired') return <Empty action={toRequests}>{t.invite.expired}</Empty>
  if (reason !== 'not_found' && reason !== 'invalid')
    return <ErrorState error={error} retry={() => setAttempt((n) => n + 1)} />

  // Signing out keeps the address, so the next sign-in lands back on this invitation.
  async function switchAccount() {
    switchingAccount()
    try {
      await gateway.signOut()
      forgetStored()
    } catch (e) {
      toast(errorText(t, e), true)
    }
  }
  return (
    <Empty
      action={
        <div className="row">
          <Button variant="primary" onClick={switchAccount}>
            {t.invite.switchAccount}
          </Button>
          {toRequests}
        </div>
      }
    >
      {t.invite.notYours}
    </Empty>
  )
}

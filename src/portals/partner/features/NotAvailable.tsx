/**
 * The server answers the same for a request that is another account's and one that is gone, and so
 * does this screen. Switching accounts keeps the address, so the next sign-in lands on it again.
 */
import { switchingAccount } from '../app/destination'
import { errorText, useApp } from '../app/context'
import { href } from '../app/router'
import { Button } from '../ui/core'
import { forgetStored } from './EmailCode'

export function NotAvailable() {
  const { t, gateway, toast } = useApp()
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
    <div className="empty">
      <h2>{t.detail.notAvailable}</h2>
      <p>{t.detail.notAvailableBody}</p>
      <div className="row">
        <Button variant="primary" onClick={switchAccount}>
          {t.invite.switchAccount}
        </Button>
        <a className="btn" href={href('requests')}>
          {t.nav.requests}
        </a>
      </div>
    </div>
  )
}

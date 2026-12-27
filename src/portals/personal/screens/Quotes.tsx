import { useState } from 'react'
import type { Request } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { useAct } from '../ui/actions'
import { Sheet } from '../ui/common'
import { usePrefs } from '../ui/prefs'
import { useChannels } from './Availability'

export function Quotes({ request }: { request: Request }) {
  const { data, gateway } = useStore()
  const channels = useChannels(gateway.mode === 'server')
  const { t } = usePrefs()
  const act = useAct()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  if (request.invited)
    return (
      <p className="hint" role="status">
        {t('quoteSent', { n: request.invited })}
      </p>
    )
  if (!channels?.providers || !data?.account?.verified || data.account.externalActions === false)
    return null
  return (
    <section className="panel stack">
      {request.invited === 0 && <p role="status">{t('quoteNone')}</p>}
      <button className="button" onClick={() => setOpen(true)}>
        {t('quoteAsk')}
      </button>
      {open && (
        <Sheet title={t('quoteAsk')} onClose={() => setOpen(false)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault()
              if (busy) return
              const form = new FormData(e.currentTarget)
              setBusy(true)
              try {
                if (
                  await act({
                    type: 'request.quotes',
                    requestId: request.id,
                    city: String(form.get('city')),
                    service: String(form.get('service')),
                    need: String(form.get('need')),
                    consent: true,
                  })
                )
                  setOpen(false)
              } finally {
                setBusy(false)
              }
            }}
          >
            <label className="field">
              {t('city')}
              <input
                name="city"
                required
                minLength={2}
                maxLength={32}
                defaultValue={data.account.city ?? ''}
                dir="auto"
              />
            </label>
            <label className="field">
              {t('quoteService')}
              <input name="service" required minLength={2} maxLength={32} dir="auto" />
            </label>
            <label className="field">
              {t('quoteNeed')}
              <textarea name="need" rows={3} minLength={4} maxLength={400} required dir="auto" />
            </label>
            <label>
              <input type="checkbox" required /> {t('quoteConsent')}
            </label>
            <button className="button" disabled={busy}>
              {t('send')}
            </button>
          </form>
        </Sheet>
      )}
    </section>
  )
}

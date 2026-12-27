/**
 * Signing in by phone when the server does it itself: it asks WhatsApp for a message to send, and
 * the link that comes back opens the session. A server without it keeps the earlier phone form.
 */
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { Button } from '../ui/core'

const PHONE = '/partner/v1/phone'

/** `open`: the server signs partners in by phone. `code`: it can also send them a code. */
type Ways = { open: boolean; code: boolean }
const NONE: Ways = { open: false, code: false }

/** Anything but a clear yes is no. */
export function usePhoneSignIn(ask: boolean) {
  const [ways, setWays] = useState(NONE)
  const check = useRef<Promise<Ways>>(Promise.resolve(NONE))
  useEffect(() => {
    if (!ask) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)
    let left = false
    check.current = fetch(`${PHONE}/availability`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const answer = response.ok ? await response.json() : null
        const open = answer?.enabled === true
        return { open, code: open && answer.code === true }
      })
      .catch(() => NONE)
      .finally(() => clearTimeout(timeout))
    void check.current.then((found) => !left && setWays(found))
    return () => {
      left = true
      clearTimeout(timeout)
      controller.abort()
    }
  }, [ask])
  return { ...ways, check }
}

type Started = { link: string } | { error: 'phone' | 'rate_limited' | 'unavailable' | 'network' }

export async function startPhone(phone: string): Promise<Started> {
  try {
    const response = await fetch(`${PHONE}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone }),
    })
    if (response.status === 422) return { error: 'phone' }
    if (response.status === 429) return { error: 'rate_limited' }
    const link: unknown = response.ok ? (await response.json()).link : null
    // Only WhatsApp is ever opened from here.
    return typeof link === 'string' && link.startsWith('https://wa.me/')
      ? { link }
      : { error: 'unavailable' }
  } catch {
    return { error: 'network' }
  }
}

export function PhoneSteps({ link, onBack }: { link: string; onBack: () => void }) {
  const { t } = useApp()
  return (
    <section className="panel stack" aria-labelledby="whatsapp-step">
      <h2 id="whatsapp-step">{t.auth.waTitle}</h2>
      <p>{t.auth.waBody}</p>
      <a className="btn primary wide" href={link} target="_blank" rel="noreferrer">
        {t.auth.waOpen}
      </a>
      <Button variant="ghost" onClick={onBack}>
        {t.common.back}
      </Button>
    </section>
  )
}

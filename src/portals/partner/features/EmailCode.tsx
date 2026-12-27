/** The email field and the code step, shared by sign-in and by linking an address in settings. */
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import {
  CODE_LENGTH,
  PartnerError,
  RESEND_SECONDS,
  toLatinDigits,
  validEmail,
  type EmailChallenge,
} from '../../../../shared/contracts/partner'
import { SIMULATOR } from '../app/mode'
import { errorText, useApp } from '../app/context'
import { fill } from '../i18n'
import { Button, Field, Notice } from '../ui/core'

/** Times are on this device's clock, so a wrong device time cannot make a fresh code look dead. */
export type Pending = { email: string; challengeId: string; expiresAt: number; resendAt: number }

export function toPending(email: string, c: EmailChallenge, now = Date.now()): Pending {
  const sent = Date.parse(c.resendAt) - RESEND_SECONDS * 1000
  return {
    email,
    challengeId: c.challengeId,
    expiresAt: now + Date.parse(c.expiresAt) - sent,
    resendAt: now + RESEND_SECONDS * 1000,
  }
}

/** Kept for the tab only, so leaving for the mail app does not lose the step. Never holds a code. */
export function useStored<T>(key: string) {
  const name = `tawallaha.partner.${key}`
  const [value, setValue] = useState<T | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(name) ?? 'null') as T | null
    } catch {
      return null
    }
  })
  function set(next: T | null) {
    try {
      if (next === null) sessionStorage.removeItem(name)
      else sessionStorage.setItem(name, JSON.stringify(next))
    } catch {
      /* the step just will not survive a reload */
    }
    setValue(next)
  }
  return [value, set] as const
}

export function forgetStored() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('tawallaha.partner.')) sessionStorage.removeItem(key)
  } catch {
    /* nothing to forget */
  }
}

/** Runs one step at a time and keeps its failure on screen next to the field. */
export function useStep() {
  const { t } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  async function run(step: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await step()
    } catch (e) {
      setError(errorText(t, e))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

export function EmailForm({
  draft,
  send,
  onSent,
}: {
  /** Holds what was typed for the other forms on the same screen. */
  draft?: RefObject<string>
  send: (email: string) => Promise<EmailChallenge>
  onSent: (pending: Pending) => void
}) {
  const { t } = useApp()
  const { busy, error, setError, run } = useStep()
  const [email, setEmail] = useState(draft?.current ?? '')
  function submit(e: FormEvent) {
    e.preventDefault()
    const clean = email.trim().toLowerCase()
    if (!validEmail(clean)) return setError(t.error.email)
    void run(async () => onSent(toPending(clean, await send(clean))))
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field label={t.common.email} error={error}>
        <input
          className="ltr"
          type="email"
          value={email}
          onChange={(e) => {
            if (draft) draft.current = e.target.value
            setEmail(e.target.value)
          }}
          autoComplete="email"
          maxLength={120}
        />
      </Field>
      <Button type="submit" variant="primary" wide busy={busy}>
        {t.auth.sendCode}
      </Button>
    </form>
  )
}

export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  return now
}

export const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function CodeStep({
  pending,
  onPending,
  send,
  resend,
  verify,
  onChangeEmail,
}: {
  pending: Pending
  onPending: (next: Pending) => void
  send: (email: string) => Promise<EmailChallenge>
  resend: (challengeId: string) => Promise<EmailChallenge>
  verify: (challengeId: string, code: string) => Promise<void>
  onChangeEmail: () => void
}) {
  const { t, simulator, toast } = useApp()
  const { busy, error, setError, run } = useStep()
  const [code, setCode] = useState('')
  const now = useNow()
  const left = pending.expiresAt - now
  const wait = pending.resendAt - now
  const expired = left <= 0

  function submit(e: FormEvent) {
    e.preventDefault()
    if (code.length !== CODE_LENGTH) return setError(t.error.code_format)
    void run(() => verify(pending.challengeId, code))
  }
  const again = () =>
    run(async () => {
      let challenge: EmailChallenge
      try {
        challenge = await resend(pending.challengeId)
      } catch (e) {
        // The server no longer holds this step: start a new one for the same address.
        if (!(e instanceof PartnerError && e.code === 'expired')) throw e
        challenge = await send(pending.email)
      }
      onPending(toPending(pending.email, challenge))
      setCode('')
      toast(t.auth.resent)
    })

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div>
        <h2>{t.auth.codeTitle}</h2>
        <p className="muted small">
          {t.auth.codeSent} <span className="ltr">{pending.email}</span>
        </p>
      </div>
      {SIMULATOR && simulator && (
        <Notice tone="attention">
          {t.auth.simNote}{' '}
          <strong className="ltr" data-testid="demo-code">
            {simulator.demoCode(pending.challengeId)}
          </strong>
        </Notice>
      )}
      <Field label={t.auth.codeLabel} error={error}>
        <input
          className="ltr code"
          value={code}
          onChange={(e) =>
            setCode(toLatinDigits(e.target.value).replace(/\D/g, '').slice(0, CODE_LENGTH))
          }
          inputMode="numeric"
          autoComplete="one-time-code"
        />
      </Field>
      <p className="muted small">
        {expired ? t.error.code_expired : fill(t.auth.expiresIn, { time: clock(left) })}
      </p>
      <Button type="submit" variant="primary" wide busy={busy} disabled={expired}>
        {t.auth.verifyCode}
      </Button>
      <div className="row">
        <Button compact disabled={wait > 0 || busy} onClick={again}>
          {t.auth.resend}
          {wait > 0 && <span className="ltr">({clock(wait)})</span>}
        </Button>
        <Button compact variant="ghost" onClick={onChangeEmail}>
          {t.auth.changeEmail}
        </Button>
      </div>
      <p className="muted small">{t.auth.identityNote}</p>
    </form>
  )
}

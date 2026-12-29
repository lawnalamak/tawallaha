/**
 * The code Tawallaha sends on WhatsApp when the person asks for it: typed and resent on the same
 * page, with nothing for them to send. Delivery comes only from the signed receipt.
 */
import { useEffect, useState, type FormEvent } from 'react'
import {
  CODE_LENGTH,
  toLatinDigits,
  type AccountType,
  type Session,
} from '../../../../shared/contracts/partner'
import { TAWALLAHA_NUMBER } from '../../../../shared/contracts/partner/registration'
import { useApp, useWorkspace } from '../app/context'
import { href } from '../app/router'
import { API_BASE } from '../data/apiBase'
import type { Dictionary } from '../i18n'
import { fill } from '../i18n'
import { Button, Field, Notice } from '../ui/core'
import { CodeStep, EmailForm, forgetStored, useNow, useStored, clock, type Pending } from './EmailCode'
import { JoinInvites } from './JoinInvites'

const PHONE = '/partner/v1/phone'

export type Registration = {
  type: AccountType
  name: string
  city: string
  service: string
  consent: true
}

/** Kept for the tab, so leaving to read the message does not lose the step. Never holds the code. */
export type CodePending = {
  phone: string
  challengeId: string
  expiresAt: number
  resendAt: number
  /** The number the code came from. */
  from: string
  register?: Registration
  email?: string
}

type Account = { businessId: string; employeeId: string }

type Welcome = Account & {
  /** The number the code came from, as the step kept it. */
  from: string
  existing: boolean
  registered: boolean
  email?: string
}

type Failure = keyof Dictionary['auth']['codeError']

const failure = (t: Dictionary, code: Failure) => t.auth.codeError[code]

async function post(path: string, body: unknown): Promise<Record<string, unknown> | Failure> {
  let response: Response
  try {
    response = await fetch(API_BASE + PHONE + path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    return 'network'
  }
  const value = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (response.ok && value) return value
  return typeof value?.error === 'string' ? (value.error as Failure) : 'unavailable'
}

export async function sendCode(
  phone: string,
  extra: Pick<CodePending, 'register' | 'email'>,
  challengeId?: string,
): Promise<{ pending: CodePending } | { error: Failure }> {
  const sent = await post('/code', { phone, consent: true, ...(challengeId ? { challengeId } : {}) })
  if (typeof sent === 'string') return { error: sent }
  const now = Date.now()
  const { expiresIn, resendIn, from } = sent
  if (
    typeof sent.challengeId !== 'string' ||
    typeof expiresIn !== 'number' ||
    typeof resendIn !== 'number' ||
    typeof from !== 'string'
  )
    return { error: 'send_unconfirmed' }
  return {
    pending: {
      ...extra,
      phone,
      challengeId: sent.challengeId,
      expiresAt: now + expiresIn * 1000,
      resendAt: now + resendIn * 1000,
      from,
    },
  }
}

export function PermissionBox({
  checked,
  error,
  onChange,
}: {
  checked: boolean
  error?: string
  onChange: (checked: boolean) => void
}) {
  const { t } = useApp()
  return (
    <div className="field">
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          aria-invalid={error ? true : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{t.auth.codePermission}</span>
      </label>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

export function PhoneCodeStep({
  pending,
  onPending,
  onBack,
  onSignedIn,
}: {
  pending: CodePending
  onPending: (next: CodePending) => void
  onBack: () => void
  /** Has the app read the session again, and answers with it. */
  onSignedIn: () => Promise<Session | null>
}) {
  const { t, gateway, toast } = useApp()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** The number is proven and has no account of its own: an invitation may be waiting. */
  const [joining, setJoining] = useState(false)
  const now = useNow()
  const left = pending.expiresAt - now
  const wait = pending.resendAt - now
  const expired = left <= 0

  const { phone, challengeId } = pending
  const [delivery, setDelivery] = useState<'delivered' | 'failed' | 'service' | 'late' | 'unknown'>()
  const failed = delivery === 'failed' || delivery === 'service'
  useEffect(() => {
    if (expired) return
    let closed = false
    let checking = false
    let finished = false
    let earliest = 0
    let timer: ReturnType<typeof setTimeout>
    const delays = [1200, 3000, 6000, 12000, 25000]
    let index = 0

    function schedule() {
      if (closed || finished || checking || document.hidden) return
      clearTimeout(timer)
      const delay = Math.max(0, earliest - Date.now())
      if (Date.now() + delay < pending.expiresAt) timer = setTimeout(check, delay)
    }

    async function check() {
      if (closed || finished || checking || document.hidden || Date.now() >= pending.expiresAt) return
      checking = true
      const result = await post('/code/status', { phone, challengeId })
      checking = false
      if (closed) return
      if (typeof result !== 'string' && (result.status === 'delivered' || result.status === 'failed')) {
        finished = true
        setDelivery(result.status === 'failed' && result.reason === 'service' ? 'service' : result.status)
        return
      }
      index++
      if (typeof result === 'string' || result.status !== 'pending') setDelivery('unknown')
      else setDelivery(index >= 3 ? 'late' : undefined)
      const delay = typeof result === 'string' ? 30000 : delays[index] ?? 45000
      earliest = Date.now() + delay
      schedule()
    }

    earliest = Date.now() + delays[0]
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [phone, challengeId, pending.expiresAt, expired])

  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (busy || expired || failed) return
    if (code.length !== CODE_LENGTH) return setError(failure(t, 'code_format'))
    setBusy(true)
    setError('')
    const answer = await post('/code/verify', {
      challengeId: pending.challengeId,
      code,
      ...(pending.register ? { register: pending.register } : {}),
    })
    // A session counts only once the server reports it, so a lost cookie never looks signed in.
    const current = typeof answer === 'string' ? null : await gateway.session().catch(() => null)
    if (typeof answer === 'string') {
      if (answer === 'no_partner' && !pending.register) return setJoining(true)
      setBusy(false)
      return setError(failure(t, answer))
    }
    // Stays busy from here: the code is spent, and this step leaves the screen either way.
    forgetStored()
    // The greeting and the email belong to the account this code opened. Another tab may have
    // signed in since, or replaced the session, before either read of it.
    const opened = answer.account as Partial<Account> | undefined
    const isOpened = (session: Session | null): session is Session =>
      !!session && session.businessId === opened?.businessId && session.employeeId === opened.employeeId
    if (isOpened(current))
      keepWelcome({
        businessId: current.businessId,
        employeeId: current.employeeId,
        from: pending.from,
        existing: answer.existing === true,
        registered: pending.register !== undefined,
        ...(pending.email ? { email: pending.email } : {}),
      })
    const shown = await onSignedIn()
    if (isOpened(shown)) return
    if (shown) return toast(t.auth.otherAccount, true)
    // The code is spent: leave its step rather than invite a second try with it.
    toast(t.auth.sessionNotKept, true)
    onBack()
  }

  async function again() {
    setBusy(true)
    setError('')
    let next = await sendCode(pending.phone, pending, pending.challengeId)
    // The earlier step is gone from the server: start a new one for the same number.
    if ('error' in next && next.error === 'code_expired') next = await sendCode(pending.phone, pending)
    setBusy(false)
    if ('error' in next) return setError(failure(t, next.error))
    onPending(next.pending)
    setCode('')
    toast(t.auth.codeRenewed)
  }

  async function joined() {
    forgetStored()
    if (await onSignedIn()) return
    toast(t.auth.sessionNotKept, true)
    onBack()
  }

  if (joining)
    return (
      <JoinInvites
        onNone={() => {
          setJoining(false)
          setBusy(false)
          setError(failure(t, 'no_partner'))
        }}
        onJoined={() => void joined()}
        onLeave={onBack}
      />
    )

  return (
    <form className="panel stack" onSubmit={confirm} noValidate>
      <div>
        <h2>{t.auth.codeTitle}</h2>
        <p className="muted small">
          {!expired && delivery === 'delivered' ? t.auth.codeDelivered : t.auth.codeSentWhatsApp}{' '}
          <bdi dir="ltr">+{pending.phone}</bdi>
        </p>
      </div>
      {!expired && failed && (
        <div role="alert">
          <Notice tone="bad">{delivery === 'service' ? t.auth.deliveryService : t.auth.deliveryFailed}</Notice>
        </div>
      )}
      {!expired && (delivery === 'late' || delivery === 'unknown') && (
        <p role="status" className="muted small">
          {delivery === 'unknown' ? t.auth.deliveryUnknown : t.auth.deliveryLate}
        </p>
      )}
      {!pending.register && (failed || delivery === 'late' || delivery === 'unknown' || expired) && (
        <a href={href('login/email')}>{t.auth.linkedEmailLogin}</a>
      )}
      <Field label={t.auth.codeLabel} error={error}>
        <input
          className="ltr code"
          autoFocus
          disabled={busy || expired || failed}
          value={code}
          onChange={(e) =>
            setCode(toLatinDigits(e.target.value).replace(/\D/g, '').slice(0, CODE_LENGTH))
          }
          inputMode="numeric"
          autoComplete="one-time-code"
        />
      </Field>
      <p className="muted small">
        {expired ? t.error.code_expired : !failed && fill(t.auth.expiresIn, { time: clock(left) })}
      </p>
      <Button type="submit" variant="primary" wide busy={busy} disabled={expired || failed}>
        {t.auth.verifyCode}
      </Button>
      <div className="row">
        <Button compact disabled={wait > 0 || busy} onClick={again}>
          {t.auth.resend}
          {wait > 0 && <span className="ltr">({clock(wait)})</span>}
        </Button>
        <Button compact variant="ghost" disabled={busy} onClick={onBack}>
          {t.auth.changeNumber}
        </Button>
      </div>
    </form>
  )
}

const WELCOME = 'tawallaha.partner.welcome'

function keepWelcome(welcome: Welcome) {
  try {
    sessionStorage.setItem(WELCOME, JSON.stringify(welcome))
  } catch {
    /* no greeting is lost worth stopping for */
  }
}

/** A contact card for Tawallaha's own number, so its messages arrive with a name. */
const contactCard =
  'data:text/vcard;charset=utf-8,' +
  encodeURIComponent(
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:;تولاها;;;',
      'FN:تولاها',
      `TEL;TYPE=CELL:+${TAWALLAHA_NUMBER}`,
      'URL:https://tawallaha.com',
      'END:VCARD',
      '',
    ].join('\r\n'),
  )

/** Shown once after a code proved the number: for this account, in this tab, until closed. */
export function WelcomeAfterCode() {
  const { t } = useApp()
  const { ws, employeeId } = useWorkspace()
  const [welcome, setWelcome] = useStored<Welcome>('welcome')
  if (welcome?.businessId !== ws.business.id || welcome.employeeId !== employeeId) return null
  // The tab's storage can be changed by hand or by a script: no card unless it still names us.
  const ours = welcome.from === TAWALLAHA_NUMBER
  return (
    <section className="panel stack tight" aria-labelledby="welcome-title">
      <h2 id="welcome-title">{fill(t.auth.welcomeTitle, { name: ws.business.name })}</h2>
      {welcome.registered && welcome.existing && (
        <Notice tone="attention">{t.auth.welcomeExisting}</Notice>
      )}
      {ours && <p>{t.auth.welcomeSave}</p>}
      <div className="row">
        {ours && (
          <a className="btn primary" href={contactCard} download="tawallaha.vcf">
            {t.auth.saveNumber}
          </a>
        )}
        <Button variant="ghost" onClick={() => setWelcome(null)}>
          {t.auth.welcomeDone}
        </Button>
      </div>
      {welcome.email && <OfferEmail email={welcome.email} />}
    </section>
  )
}

/** The address typed at registration proves nothing until its own code comes back. */
function OfferEmail({ email }: { email: string }) {
  const { t, gateway } = useApp()
  const { ws, employeeId } = useWorkspace()
  // The same step as in the settings, so a reload on the way to the mail app does not lose it.
  const [pending, setPending] = useStored<Pending>(`link.${employeeId}`)
  const draft = { current: email }
  if (ws.loginEmail) return ws.loginEmail === email ? <p role="status">{t.auth.linkDone}</p> : null
  if (pending)
    return (
      <CodeStep
        pending={pending}
        onPending={setPending}
        send={(to) => gateway.linkEmailStart(to)}
        resend={(id) => gateway.emailResend(id)}
        verify={async (id, code) => {
          await gateway.linkEmailVerify(id, code)
          setPending(null)
        }}
        onChangeEmail={() => setPending(null)}
      />
    )
  return (
    <div className="stack tight">
      <p className="muted small">
        {t.auth.welcomeEmail} <span className="ltr">{email}</span>
      </p>
      <EmailForm draft={draft} send={(to) => gateway.linkEmailStart(to)} onSent={setPending} />
    </div>
  )
}

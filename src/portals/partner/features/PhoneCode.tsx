/**
 * The code Tawallaha sends on WhatsApp when the person asks for it: typed and resent on the same
 * page, with nothing for them to send. "Sent" is said only once the server says it was.
 */
import { useState, type FormEvent } from 'react'
import { CODE_LENGTH, toLatinDigits, type AccountType } from '../../../../shared/contracts/partner'
import { useApp, useWorkspace } from '../app/context'
import type { Dictionary } from '../i18n'
import { fill } from '../i18n'
import { Button, Field, Notice } from '../ui/core'
import { CodeStep, EmailForm, forgetStored, useNow, useStored, clock, type Pending } from './EmailCode'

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

type Welcome = {
  businessId: string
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
    response = await fetch(PHONE + path, {
      method: 'POST',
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
  onSignedIn: () => void
}) {
  const { t, gateway, toast } = useApp()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const now = useNow()
  const left = pending.expiresAt - now
  const wait = pending.resendAt - now
  const expired = left <= 0

  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (busy) return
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
    setBusy(false)
    if (typeof answer === 'string') return setError(failure(t, answer))
    if (!current) return setError(failure(t, 'unavailable'))
    forgetStored()
    keepWelcome({
      businessId: current.businessId,
      from: pending.from,
      existing: answer.existing === true,
      registered: pending.register !== undefined,
      ...(pending.email ? { email: pending.email } : {}),
    })
    onSignedIn()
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
    toast(t.auth.resent)
  }

  return (
    <form className="panel stack" onSubmit={confirm} noValidate>
      <div>
        <h2>{t.auth.codeTitle}</h2>
        <p className="muted small">
          {t.auth.codeSentWhatsApp} <span className="ltr">+{pending.phone}</span>
        </p>
      </div>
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
        <Button compact variant="ghost" onClick={onBack}>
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

/** A contact card for the number the code came from, so its messages arrive with a name. */
const contactCard = (from: string) =>
  'data:text/vcard;charset=utf-8,' +
  encodeURIComponent(
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:;تولاها;;;',
      'FN:تولاها',
      `TEL;TYPE=CELL:+${from.replace(/\D/g, '')}`,
      'URL:https://tawallaha.com',
      'END:VCARD',
      '',
    ].join('\r\n'),
  )

/** Shown once after a code proved the number: for this account, in this tab, until closed. */
export function WelcomeAfterCode() {
  const { t } = useApp()
  const { ws } = useWorkspace()
  const [welcome, setWelcome] = useStored<Welcome>('welcome')
  if (welcome?.businessId !== ws.business.id) return null
  return (
    <section className="panel stack tight" aria-labelledby="welcome-title">
      <h2 id="welcome-title">{fill(t.auth.welcomeTitle, { name: ws.business.name })}</h2>
      {welcome.registered && welcome.existing && (
        <Notice tone="attention">{t.auth.welcomeExisting}</Notice>
      )}
      <p>{t.auth.welcomeSave}</p>
      <div className="row">
        <a className="btn primary" href={contactCard(welcome.from)} download="tawallaha.vcf">
          {t.auth.saveNumber}
        </a>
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

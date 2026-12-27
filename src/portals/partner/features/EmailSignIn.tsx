/**
 * Sign-in by email. Proving the address signs in a linked member; otherwise it only proves who the
 * person is, and nothing is created until they register.
 */
import { useRef, useState, type FormEvent, type RefObject } from 'react'
import { PartnerError } from '../../../../shared/contracts/partner'
import { useApp } from '../app/context'
import { Button, Notice } from '../ui/core'
import { CodeStep, EmailForm, forgetStored, useStep, useStored, type Pending } from './EmailCode'
import { emptyProfile, PartnerFields, profileErrors, ConsentBox, type Errors } from './PartnerFields'
import { navigate, useRoute } from '../app/router'

type Flow =
  | ({ stage: 'code' } & Pending)
  | { stage: 'register'; email: string; challengeId: string; possibleDuplicate: boolean }

export function EmailSignIn({
  email,
  onSignedIn,
}: {
  email: RefObject<string>
  onSignedIn: () => void
}) {
  const { t, gateway } = useApp()
  const register = useRoute().path[0] === 'register'
  const [flow, setFlow] = useStored<Flow>('email')
  const [notice, setNotice] = useState('')

  /** A session counts only once the server reports it, so a lost cookie never looks signed in. */
  async function enter() {
    if (!(await gateway.session())) throw new PartnerError('unavailable')
    forgetStored()
    onSignedIn()
  }
  const restart = (message = '') => {
    setNotice(message)
    setFlow(null)
  }

  if (flow?.stage === 'register') {
    if (flow.possibleDuplicate)
      return (
        <section className="panel stack">
          <h2>{t.auth.duplicateTitle}</h2>
          <p>{t.auth.duplicateBody}</p>
          <Button
            variant="primary"
            onClick={() => {
              forgetStored()
              navigate('login')
            }}
          >
            {t.auth.duplicateButton}
          </Button>
          <Button variant="ghost" onClick={() => restart()}>
            {t.auth.changeEmail}
          </Button>
        </section>
      )
    return (
      <EmailRegister
        email={flow.email}
        challengeId={flow.challengeId}
        enter={enter}
        onBack={() => restart()}
        onStale={restart}
      />
    )
  }

  if (flow)
    return (
      <section className="panel">
        <CodeStep
          pending={flow}
          onPending={(next) => setFlow({ stage: 'code', ...next })}
          send={(email) => gateway.emailStart(email)}
          resend={(id) => gateway.emailResend(id)}
          verify={async (id, code) => {
            const result = await gateway.emailVerify(id, code)
            if (result.outcome === 'signed_in') return enter()
            setFlow({
              stage: 'register',
              email: flow.email,
              challengeId: id,
              possibleDuplicate: result.possibleDuplicate,
            })
          }}
          onChangeEmail={() => restart()}
        />
      </section>
    )

  return (
    <section className="panel stack">
      <div>
        <h2>{register ? t.auth.emailRegisterTitle : t.auth.emailTitle}</h2>
        <p className="muted small">{register ? t.auth.emailRegisterBody : t.auth.emailBody}</p>
      </div>
      {notice && <Notice tone="attention">{notice}</Notice>}
      <EmailForm
        draft={email}
        send={(email) => gateway.emailStart(email)}
        onSent={(pending) => {
          setNotice('')
          setFlow({ stage: 'code', ...pending })
        }}
      />
      <p className="muted small">{t.auth.identityNote}</p>
    </section>
  )
}

function EmailRegister({
  email,
  challengeId,
  enter,
  onBack,
  onStale,
}: {
  email: string
  challengeId: string
  enter: () => Promise<void>
  onBack: () => void
  onStale: (message: string) => void
}) {
  const { t, gateway } = useApp()
  const { busy, error, run } = useStep()
  const [values, setValues] = useState(emptyProfile)
  const [agree, setAgree] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  // The same details retried after a lost answer keep their key, so no second partner appears.
  const sent = useRef<{ print: string; key: string } | null>(null)

  function submit(e: FormEvent) {
    e.preventDefault()
    const found = profileErrors(t, values)
    if (!agree) found.agree = t.error.required
    setErrors(found)
    if (Object.keys(found).length) return
    const print = JSON.stringify(values)
    if (sent.current?.print !== print) sent.current = { print, key: crypto.randomUUID() }
    const { key } = sent.current
    void run(async () => {
      try {
        await gateway.emailRegister({ ...values, consent: true, challengeId }, key)
      } catch (failure) {
        if (failure instanceof PartnerError && failure.message === 'identity_expired')
          return onStale(t.error.identity_expired)
        throw failure
      }
      await enter()
    })
  }

  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <div>
        <h2>{t.auth.noPartnerTitle}</h2>
        <p className="muted small">
          {t.auth.noPartnerBody} <span className="ltr">{email}</span>
        </p>
      </div>
      <Notice tone="attention">{t.auth.identityNote}</Notice>
      {error && <Notice tone="bad">{error}</Notice>}
      <PartnerFields values={values} errors={errors} onChange={setValues} />
      <ConsentBox checked={agree} error={errors.agree} onChange={setAgree} />
      <Button type="submit" variant="primary" wide busy={busy}>
        {t.auth.registerEmailButton}
      </Button>
      <Button variant="ghost" onClick={onBack}>
        {t.auth.changeEmail}
      </Button>
    </form>
  )
}

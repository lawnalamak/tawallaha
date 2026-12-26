import { useState, type FormEvent } from 'react'
import {
  ACCOUNT_TYPES,
  CITY_WORDS,
  NAME_WORDS,
  SERVICE_WORDS,
  normalizePhone,
  validEmail,
  validShortField,
  type AccountType,
  type Signup,
} from '../../../../shared/contracts/partner'
import { PRIVACY_URL, SUPPORT_EMAIL, VERIFY_URL } from '../app/config'
import { errorText, useApp } from '../app/context'
import { href, navigate } from '../app/router'
import { Button, Field, Notice } from '../ui/core'
import mascot from '../assets/friend.webp'
import { Brand, LanguageButton } from './Brand'

export function Auth({ register, onSignedIn }: { register: boolean; onSignedIn: () => void }) {
  const { t, simulator } = useApp()
  return (
    <div className="auth">
      <div className="auth-story">
        <Brand />
        <img className="auth-mascot" src={mascot} alt="" width={260} height={260} />
        <div className="stack">
          <h1>{t.auth.headline}</h1>
          <p>{t.auth.intro}</p>
        </div>
        <div>
          <LanguageButton />
        </div>
      </div>
      <main className="auth-main" id="main">
        <nav className="tabs" aria-label={t.auth.login}>
          <a href={href('login')} aria-current={!register}>
            {t.auth.login}
          </a>
          <a href={href('register')} aria-current={register}>
            {t.auth.register}
          </a>
        </nav>
        {register ? <Register onSignedIn={onSignedIn} /> : <Login onSignedIn={onSignedIn} />}
        {simulator && <Demo onSignedIn={onSignedIn} />}
        <a className="small" href={PRIVACY_URL} target="_blank" rel="noreferrer">
          {t.auth.privacy}
        </a>
      </main>
    </div>
  )
}

/** Live: a native post to the existing verification page, which returns the WhatsApp step. */
function hidden(values: Record<string, string>) {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = VERIFY_URL
  for (const [name, value] of Object.entries(values)) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}

type Errors = Partial<Record<'name' | 'city' | 'service' | 'email' | 'phone' | 'agree' | 'form', string>>

function Register({ onSignedIn }: { onSignedIn: () => void }) {
  const app = useApp()
  const { t, simulator } = app
  const [values, setValues] = useState({
    type: 'establishment' as AccountType,
    name: '',
    city: '',
    service: '',
    email: '',
    phone: '',
  })
  const [agree, setAgree] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [verify, setVerify] = useState<Signup | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [key]: e.target.value }))

  function check(): Errors {
    const found: Errors = {}
    if (!validShortField(values.name, NAME_WORDS)) found.name = t.error.short_field
    if (!validShortField(values.city, CITY_WORDS))
      found.city = validShortField(values.city, 32) ? t.error.words_city : t.error.short_field
    if (!validShortField(values.service, SERVICE_WORDS))
      found.service = validShortField(values.service, 32) ? t.error.words_service : t.error.short_field
    if (!validEmail(values.email)) found.email = t.error.email
    if (!normalizePhone(values.phone)) found.phone = t.error.phone
    if (!agree) found.agree = t.error.required
    return found
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const found = check()
    setErrors(found)
    if (Object.keys(found).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    const data: Signup = { ...values, email: values.email.trim().toLowerCase() }
    if (simulator) return setVerify(data)
    const { type: _type, ...legacy } = data
    hidden({ ...legacy, mode: 'join', save: 'yes' })
  }

  async function finish(data: Signup) {
    setBusy(true)
    try {
      await simulator!.register(data)
      navigate('')
      onSignedIn()
    } catch (error) {
      setErrors({ form: errorText(t, error) })
      setVerify(null)
    } finally {
      setBusy(false)
    }
  }

  if (verify)
    return (
      <section className="panel stack">
        <h2>{t.auth.verifyTitle}</h2>
        <p>{t.auth.verifyBody}</p>
        <p className="ltr">+{normalizePhone(verify.phone)}</p>
        <Button variant="primary" busy={busy} onClick={() => finish(verify)}>
          {t.auth.verifyButton}
        </Button>
        <Button variant="ghost" onClick={() => setVerify(null)}>
          {t.common.back}
        </Button>
      </section>
    )

  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <div>
        <h2>{t.auth.registerTitle}</h2>
        <p className="muted small">{t.auth.registerBody}</p>
      </div>
      {errors.form && <Notice tone="bad">{errors.form}</Notice>}
      <fieldset className="field">
        <legend>{t.auth.typeLabel}</legend>
        <div className="segmented">
          {ACCOUNT_TYPES.map((type) => (
            <label key={type}>
              <input
                type="radio"
                name="type"
                checked={values.type === type}
                onChange={() => setValues((v) => ({ ...v, type }))}
              />
              <span>{t.auth[type]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={t.auth.businessName} error={errors.name}>
        <input value={values.name} onChange={set('name')} maxLength={32} autoComplete="organization" />
      </Field>
      <div className="grid2">
        <Field label={t.common.city} error={errors.city}>
          <input
            value={values.city}
            onChange={set('city')}
            maxLength={32}
            autoComplete="address-level2"
          />
        </Field>
        <Field label={t.auth.service} hint={t.auth.serviceHint} error={errors.service}>
          <input value={values.service} onChange={set('service')} maxLength={32} />
        </Field>
      </div>
      <Field label={t.common.phone} hint={t.auth.phoneHint} error={errors.phone}>
        <input
          className="ltr"
          value={values.phone}
          onChange={set('phone')}
          inputMode="tel"
          autoComplete="tel"
          maxLength={20}
        />
      </Field>
      <Field label={t.common.email} error={errors.email}>
        <input
          className="ltr"
          type="email"
          value={values.email}
          onChange={set('email')}
          autoComplete="email"
          maxLength={120}
        />
      </Field>
      <div className="field">
        <label className="check">
          <input
            type="checkbox"
            checked={agree}
            aria-invalid={errors.agree ? true : undefined}
            onChange={(e) => setAgree(e.target.checked)}
          />
          <span>{t.auth.saveConsent}</span>
        </label>
        {errors.agree && (
          <span className="err" role="alert">
            {errors.agree}
          </span>
        )}
      </div>
      <Button type="submit" variant="primary" wide>
        {t.auth.registerButton}
      </Button>
      {!simulator && <p className="muted small">{t.auth.liveNotice}</p>}
    </form>
  )
}

function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const { t, simulator } = useApp()
  const [values, setValues] = useState({ phone: '', email: '' })
  const [errors, setErrors] = useState<Errors>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const found: Errors = {}
    const phone = normalizePhone(values.phone)
    if (!phone) found.phone = t.error.phone
    if (!validEmail(values.email)) found.email = t.error.email
    setErrors(found)
    if (Object.keys(found).length) return
    if (!simulator) return hidden({ ...values, mode: 'login' })
    const businessId = simulator.findByPhone(phone!)
    // An unknown number gets the same message as the verification step, not "no such account".
    if (!businessId) return setErrors({ form: t.auth.verifyBody })
    await simulator.signIn(businessId)
    navigate('')
    onSignedIn()
  }
  return (
    <>
      <form className="panel form" onSubmit={submit} noValidate>
        <div>
          <h2>{t.auth.loginTitle}</h2>
          <p className="muted small">{t.auth.loginBody}</p>
        </div>
        {errors.form && <Notice>{errors.form}</Notice>}
        <Field label={t.common.phone} error={errors.phone}>
          <input
            className="ltr"
            value={values.phone}
            onChange={(e) => setValues({ ...values, phone: e.target.value })}
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
          />
        </Field>
        <Field label={t.common.email} error={errors.email}>
          <input
            className="ltr"
            type="email"
            value={values.email}
            onChange={(e) => setValues({ ...values, email: e.target.value })}
            autoComplete="email"
            maxLength={120}
          />
        </Field>
        <Button type="submit" variant="primary" wide>
          {t.auth.loginButton}
        </Button>
      </form>
      <details className="panel">
        <summary>{t.auth.recovery}</summary>
        <div className="stack tight">
          <p>{t.auth.recoveryBody}</p>
          <a href={`mailto:${SUPPORT_EMAIL}`}>{t.auth.recoveryMail}</a>
        </div>
      </details>
    </>
  )
}

function Demo({ onSignedIn }: { onSignedIn: () => void }) {
  const { t, simulator } = useApp()
  async function enter(businessId: string, employeeId: string) {
    await simulator!.signIn(businessId, employeeId)
    navigate('')
    onSignedIn()
  }
  return (
    <section className="panel stack tight" aria-labelledby="demo-title">
      <h2 id="demo-title">{t.auth.demoTitle}</h2>
      <p className="muted small">{t.auth.demoBody}</p>
      {simulator!.demoAccounts().map((account) => (
        <div key={account.businessId} className="stack tight">
          <h3>{account.name}</h3>
          <div className="row">
            {account.people.map((p) => (
              <Button key={p.id} compact onClick={() => enter(account.businessId, p.id)}>
                {t.role[p.role]}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}

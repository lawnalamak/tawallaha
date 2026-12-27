import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { normalizePhone, validEmail, type Signup } from '../../../../shared/contracts/partner'
import { PHONE_RETURNS } from '../../../../shared/contracts/partner/phone'
import { PRIVACY_URL, SUPPORT_EMAIL, VERIFY_URL } from '../app/config'
import { SIMULATOR } from '../app/mode'
import { errorText, useApp } from '../app/context'
import { leaveForWhatsApp, peekDestination, safeDestination } from '../app/destination'
import { href, useRoute } from '../app/router'
import { Button, Field, Notice } from '../ui/core'
import mascot from '../assets/friend.webp'
import { Brand, LanguageButton } from './Brand'
import { EmailSignIn } from './EmailSignIn'
import { PhoneSteps, startPhone, usePhoneSignIn } from './PhoneSignIn'
import { ConsentBox, emptyProfile, PartnerFields, profileErrors, type Errors } from './PartnerFields'

export function Auth({ register, onSignedIn }: { register: boolean; onSignedIn: () => void }) {
  const { t, simulator, locale } = useApp()
  const route = useRoute()
  const byEmail = route.path[1] === 'email'
  // Why a link from WhatsApp opened nothing, when that is how this screen was reached.
  const returned = PHONE_RETURNS.find((reason) => reason === route.query.get('phone'))
  const [emailReady, setEmailReady] = useState<boolean | null>(null)
  useEffect(() => {
    if (!byEmail || simulator) return
    const controller = new AbortController()
    // A check the person has walked away from has no answer to report.
    let left = false
    const timeout = setTimeout(() => controller.abort(), 6000)
    fetch('/partner/v1/availability', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => response.ok && (await response.json()).email === true)
      .then((ready) => !left && setEmailReady(ready))
      .catch(() => !left && setEmailReady(false))
      .finally(() => clearTimeout(timeout))
    return () => {
      left = true
      clearTimeout(timeout)
      controller.abort()
    }
  }, [byEmail, simulator])
  const tab = register ? 'register' : 'login'
  const method = byEmail ? '/email' : ''
  const heading = safeDestination(location.hash) ?? peekDestination()
  // Each sign-in method has its own email box. What was typed follows the person between them,
  // including keys that land before the screen has switched. Gone once someone is signed in.
  const email = useRef('')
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
        {heading && (
          <Notice>
            {heading.startsWith('invite/') ? t.invite.signInFirst : t.invite.signInRequest}
          </Notice>
        )}
        <nav className="tabs" aria-label={t.auth.login}>
          <a href={href(`login${method}`)} aria-current={!register}>
            {t.auth.login}
          </a>
          <a href={href(`register${method}`)} aria-current={register}>
            {t.auth.register}
          </a>
        </nav>
        <nav className="methods" aria-label={t.auth.method}>
          <a href={href(tab)} aria-current={!byEmail}>
            {t.auth.byPhone}
          </a>
          <a href={href(`${tab}/email`)} aria-current={byEmail}>
            {t.auth.byEmail}
          </a>
        </nav>
        {returned && !register && !byEmail && (
          <div role="alert">
            <Notice tone="bad">{t.auth.phoneReturn[returned]}</Notice>
          </div>
        )}
        {byEmail && !simulator && !emailReady ? (
          <section className="panel stack" role="status">
            <h2>{register ? t.auth.register : t.auth.login}</h2>
            <p>
              {emailReady === null
                ? locale === 'ar'
                  ? 'نتحقق من توفر البريد…'
                  : 'Checking email availability…'
                : locale === 'ar'
                  ? 'التحقق بالبريد غير متاح حاليًا. تقدر تتابع برقم واتساب النشاط.'
                  : 'Email verification is currently unavailable. Continue with your business WhatsApp number.'}
            </p>
            <a href={href(tab)}>{t.auth.byPhone}</a>
          </section>
        ) : byEmail ? (
          <EmailSignIn email={email} onSignedIn={onSignedIn} />
        ) : register ? (
          <Register email={email} onSignedIn={onSignedIn} />
        ) : (
          <Login email={email} onSignedIn={onSignedIn} />
        )}
        {SIMULATOR && simulator && <Demo byEmail={byEmail} onSignedIn={onSignedIn} />}
        <a className="small" href={PRIVACY_URL} target="_blank" rel="noreferrer">
          {t.auth.privacy}
        </a>
      </main>
    </div>
  )
}

/** Live: a native post to the existing verification page, which returns the WhatsApp step. */
function hidden(values: Record<string, string>) {
  leaveForWhatsApp()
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
  // The verification page accepts a post only from a site it can name. A host that sends
  // `Referrer-Policy: no-referrer` would make the browser say `Origin: null`, so this one
  // page change names the site, and nothing beyond it.
  const referrer = document.createElement('meta')
  referrer.name = 'referrer'
  referrer.content = 'strict-origin'
  document.head.append(referrer)
  document.body.append(form)
  form.submit()
}

type FormProps = { email: RefObject<string>; onSignedIn: () => void }

function Register({ email, onSignedIn }: FormProps) {
  const app = useApp()
  const { t, simulator } = app
  const [values, setValues] = useState({ ...emptyProfile, email: email.current, phone: '' })
  const [agree, setAgree] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [verify, setVerify] = useState<Signup | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (key: 'email' | 'phone') => (e: { target: { value: string } }) => {
    if (key === 'email') email.current = e.target.value
    setValues((v) => ({ ...v, [key]: e.target.value }))
  }

  function check(): Errors {
    const found = profileErrors(t, values)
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
      <PartnerFields values={values} errors={errors} onChange={setValues} />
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
      <ConsentBox checked={agree} error={errors.agree} onChange={setAgree} />
      <Button type="submit" variant="primary" wide>
        {t.auth.registerButton}
      </Button>
      {!simulator && <p className="muted small">{t.auth.liveNotice}</p>}
    </form>
  )
}

function Login({ email, onSignedIn }: FormProps) {
  const { t, simulator } = useApp()
  const [values, setValues] = useState({ phone: '', email: email.current })
  const [errors, setErrors] = useState<Errors>({})
  const portal = usePhoneSignIn(!simulator)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)

  /** The portal's own sign-in: the number alone, proven on WhatsApp. */
  async function byPortal(phone: string) {
    setBusy(true)
    const started = await startPhone(phone)
    setBusy(false)
    if ('link' in started) {
      leaveForWhatsApp()
      return setLink(started.link)
    }
    setErrors(started.error === 'phone' ? { phone: t.error.phone } : { form: t.error[started.error] })
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const found: Errors = {}
    const phone = normalizePhone(values.phone)
    if (!phone) found.phone = t.error.phone
    if (!portal.open && !validEmail(values.email)) found.email = t.error.email
    setErrors(found)
    if (Object.keys(found).length) return
    if (!simulator) {
      // The check may still be on its way: wait for it rather than guess.
      if (await portal.check.current) return byPortal(phone!)
      return hidden({ ...values, mode: 'login' })
    }
    const businessId = simulator.findByPhone(phone!)
    // An unknown number gets the same message as the verification step, not "no such account".
    if (!businessId) return setErrors({ form: t.auth.verifyBody })
    await simulator.signIn(businessId)
    onSignedIn()
  }
  if (link) return <PhoneSteps link={link} onBack={() => setLink('')} />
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
        {!portal.open && (
          <Field label={t.common.email} error={errors.email}>
            <input
              className="ltr"
              type="email"
              value={values.email}
              onChange={(e) => {
                email.current = e.target.value
                setValues({ ...values, email: e.target.value })
              }}
              autoComplete="email"
              maxLength={120}
            />
          </Field>
        )}
        <Button type="submit" variant="primary" busy={busy} wide>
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

function Demo({ byEmail, onSignedIn }: { byEmail: boolean; onSignedIn: () => void }) {
  const { t, simulator } = useApp()
  async function enter(businessId: string, employeeId: string) {
    await simulator!.signIn(businessId, employeeId)
    onSignedIn()
  }
  return (
    <section className="panel stack tight" aria-labelledby="demo-title">
      <h2 id="demo-title">{t.auth.demoTitle}</h2>
      <p className="muted small">{t.auth.demoBody}</p>
      {byEmail && (
        <p className="small">
          {t.auth.demoEmail} <span className="ltr">{simulator!.demoEmail}</span>
        </p>
      )}
      <a className="small" href={href(`invite/${simulator!.demoInvite}`)}>
        {t.invite.demoLink}
      </a>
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

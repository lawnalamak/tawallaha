/** دخول برمز يصل إلى البريد. لا يطلب رقم جوال ولا يربط الحساب بواتساب. */
import { useEffect, useState } from 'react'
import type { EmailStart } from '../../../../shared/contracts/personal'
import type { DemoGateway } from '../data/demo'
import { GatewayError } from '../data/gateway'
import { useStore } from '../data/store'
import type { Key } from '../i18n'
import { latinDigits } from '../lib/format'
import { go } from '../lib/router'
import { Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'
import { SignedIn } from './Welcome'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function SignIn() {
  const { t, lang, toast } = usePrefs()
  const { gateway, data, reload } = useStore()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState<EmailStart | null>(null)
  const [error, setError] = useState<{ key: Key; n?: number } | null>(null)
  const [dead, setDead] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [demoCode, setDemoCode] = useState<string>()
  const demo = gateway.mode === 'demo' ? (gateway as DemoGateway) : null

  useEffect(() => {
    if (!sent) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [sent])

  if (data?.account?.verified) return <SignedIn account={data.account} />

  const fail = (caught: unknown) => {
    if (caught instanceof GatewayError && caught.kind === 'rejected') setError({ key: 'emailRefused' })
    else toast('errNetwork')
  }

  async function start() {
    const address = email.trim()
    if (!EMAIL.test(address) || address.length > 254) return setError({ key: 'emailInvalid' })
    setBusy(true)
    setError(null)
    try {
      const next = await gateway.startEmail(address, lang)
      setSent(next)
      setNow(Date.now())
      setCode('')
      setDead(false)
      setDemoCode(await demo?.demoCode(next.challengeId))
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
    }
  }

  async function verify() {
    if (!sent) return
    setBusy(true)
    setError(null)
    try {
      const result = await gateway.verifyEmail(sent.challengeId, code)
      if (result.state === 'verified') return await reload()
      setCode('')
      if (result.state === 'invalid') return setError({ key: 'codeWrong', n: result.attemptsLeft })
      setDead(true)
      setError({ key: result.state === 'locked' ? 'codeLocked' : 'codeExpired' })
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
    }
  }

  const expired = !!sent && now >= Date.parse(sent.expiresAt)
  const wait = sent ? Math.max(0, Math.ceil((Date.parse(sent.resendAt) - now) / 1000)) : 0
  const problem = expired ? { key: 'codeExpired' as const } : error

  return (
    <Page title={t('emailSignIn')} back="/">
      {!sent ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <p>{t('emailWhy')}</p>
          <label className="field">
            {t('emailLabel')}
            <input
              type="email"
              dir="ltr"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {t(error.key)}
            </p>
          )}
          <button className="button" disabled={busy || !email.trim()}>
            {t('emailSend')}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void verify()
          }}
        >
          <p>{t('emailSent', { email: '\u2066' + email.trim() + '\u2069' })}</p>
          {demoCode && <p className="demo-banner">{t('demoCodeHint', { code: demoCode })}</p>}
          <label className="field">
            {t('codeLabel')}
            <input
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(latinDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
            />
          </label>
          {problem && (
            <p className="error" role="alert">
              {t(problem.key, 'n' in problem && problem.n !== undefined ? { n: problem.n } : undefined)}
            </p>
          )}
          <div className="stack">
            <button className="button" disabled={busy || code.length !== 6 || dead || expired}>
              {t('codeSubmit')}
            </button>
            <button
              type="button"
              className="button quiet"
              disabled={busy || wait > 0}
              onClick={() => void start()}
            >
              {wait > 0 ? t('codeResendIn', { n: wait }) : t('codeResend')}
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                setSent(null)
                setError(null)
              }}
            >
              {t('emailChange')}
            </button>
          </div>
        </form>
      )}
      <button className="link" onClick={() => go('/', true)}>
        {t('guestContinue')}
      </button>
    </Page>
  )
}

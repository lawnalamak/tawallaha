import { DirectContact } from './Availability'
import { useEffect, useState } from 'react'
import type { Account, LinkStart } from '../../../../shared/contracts/personal'
import type { DemoGateway } from '../data/demo'
import { GatewayError } from '../data/gateway'
import { useStore } from '../data/store'
import { LANGUAGES, type Lang } from '../i18n'
import { normalizePhone } from '../lib/format'
import { go, returnTo } from '../lib/router'
import { Friend, Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'

export const markWelcomed = () => {
  try {
    localStorage.setItem('tw.welcomed', '1')
  } catch {
    /* بلا تخزين تظهر شاشة الترحيب مرة أخرى. */
  }
}

/** من دخل من رابط مباشر تخطّى الترحيب؛ لا نعيده إليه عند ذهابه للرئيسية. */
export const goHome = () => {
  markWelcomed()
  go('/', true)
}

export function LanguageSelect() {
  const { t, chosen, setLang } = usePrefs()
  return (
    <label className="field language">
      {t('language')}
      <select value={chosen} onChange={(e) => setLang(e.target.value as Lang | 'auto')}>
        <option value="auto">{t('langAuto')}</option>
        {Object.entries(LANGUAGES).map(([code, info]) => (
          <option key={code} value={code}>
            {info.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Welcome({ direct = false, whatsapp = false }: { direct?: boolean; whatsapp?: boolean }) {
  const { t } = usePrefs()
  const enter = (path: string) => {
    markWelcomed()
    go(path, true)
  }
  return (
    <section className="page welcome">
      <Friend size={240} className="hello" />
      <h1>{t('appName')}</h1>
      <p className="tagline">{t('tagline')}</p>
      <ul>
        <li>{t('intro1')}</li>
        <li>{t('intro2')}</li>
        <li>{t('intro3')}</li>
      </ul>
      {direct ? (
        <DirectContact />
      ) : (
        <>
          <button className="button" onClick={() => enter('/')}>
            {t('startNow')}
          </button>
          <button className="button quiet" onClick={() => enter('/signin')}>
            {t('emailSignIn')}
          </button>
          {whatsapp && (
            <button className="button quiet" onClick={() => enter('/link')}>
              {t('linkWhatsApp')}
            </button>
          )}
        </>
      )}
      <LanguageSelect />
    </section>
  )
}

export function LinkPhone() {
  const { data } = useStore()
  return <PhoneForm key={data?.account?.id ?? 'guest'} />
}

function PhoneForm() {
  const { t, toast } = usePrefs()
  const { gateway, data, reload } = useStore()
  const [phone, setPhone] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [link, setLink] = useState<LinkStart | null>(null)
  const [conflict, setConflict] = useState(false)
  const [expired, setExpired] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const account = data?.account

  async function start() {
    const number = normalizePhone(phone)
    if (!number) return setInvalid(true)
    setInvalid(false)
    setBusy(true)
    try {
      setConflict(false)
      setLink(await gateway.startLink(number, account?.id))
      setExpired(false)
    } catch (error) {
      if (error instanceof GatewayError && (error.kind === 'identity' || error.kind === 'auth')) {
        await reload()
        toast(error.kind === 'identity' ? 'accountChanged' : 'sessionEnded')
      } else if (error instanceof GatewayError && error.message === 'unavailable') setUnavailable(true)
      else toast('errNetwork')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!link || expired) return
    let alive = true
    let checking = false
    const timer = window.setInterval(async () => {
      if (!alive || checking) return
      checking = true
      try {
        const status = await gateway.linkStatus(link.linkId)
        if (!alive) return
        if (status.state === 'conflict') {
          setConflict(true)
          setLink(null)
        }
        if (status.state === 'expired') setExpired(true)
        if (status.state === 'verified') {
          clearInterval(timer)
          await reload()
          setLink(null)
        }
      } catch (error) {
        if (
          alive &&
          error instanceof GatewayError &&
          (error.kind === 'auth' || error.kind === 'identity')
        ) {
          clearInterval(timer)
          setLink(null)
          await reload()
          toast(error.kind === 'identity' ? 'accountChanged' : 'sessionEnded')
        }
      } finally {
        checking = false
      }
    }, 1500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [link, expired, gateway, reload, toast])

  if (account?.phoneMasked) return <SignedIn account={account} />

  const demo = __SIMULATOR__ && gateway.mode === 'demo' ? (gateway as DemoGateway) : null
  return (
    <Page title={t('linkTitle')} back="/">
      <p>{t('linkWhy')}</p>
      {account?.emailMasked && <p dir="auto">{account.emailMasked}</p>}
      {conflict && (
        <p role="alert" className="error">
          {t('linkConflict')}
        </p>
      )}
      {!link ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <label className="field">
            {t('phoneLabel')}
            <input
              type="tel"
              dir="ltr"
              autoComplete="tel"
              value={phone}
              aria-invalid={invalid}
              onChange={(e) => setPhone(e.target.value)}
            />
            <small>{t('phoneHint')}</small>
          </label>
          {invalid && (
            <p className="error" role="alert">
              {t('phoneInvalid')}
            </p>
          )}
          {unavailable && (
            <p className="error" role="alert">
              {t('linkUnavailable')}
            </p>
          )}
          <button className="button" disabled={busy || !phone.trim()}>
            {t('getCode')}
          </button>
        </form>
      ) : expired ? (
        <>
          <p role="alert">{t('codeExpired')}</p>
          <button className="button" onClick={() => void start()}>
            {t('newCode')}
          </button>
        </>
      ) : (
        <>
          <p className="code" dir="ltr">
            {link.code}
          </p>
          <p>{t('sendCodeHint')}</p>
          {!demo && (
            <a className="button" href={link.waUrl} target="_blank" rel="noreferrer noopener">
              {t('openWhatsApp')}
            </a>
          )}
          <p className="waiting" role="status">
            {t('waitingCode')}
          </p>
          {demo && (
            <div className="simulate">
              <button
                className="button small"
                onClick={() => void demo.simulateVerification(link.linkId, false)}
              >
                {t('simNewUser')}
              </button>
              <button
                className="button small"
                onClick={() => void demo.simulateVerification(link.linkId, true)}
              >
                {t('simOldUser')}
              </button>
            </div>
          )}
        </>
      )}
      <button className="link" onClick={goHome}>
        {t('skip')}
      </button>
    </Page>
  )
}

/** ما يراه صاحب الحساب بعد الدخول بالبريد أو ربط الجوال. */
export function SignedIn({ account }: { account: Account }) {
  const { t } = usePrefs()
  // من جاء من صفحة حذف الحساب يعود إليها؛ الحذف نفسه يبقى بتأكيده هناك.
  useEffect(() => {
    const back = returnTo()
    if (!back) return
    markWelcomed()
    go(back, true)
  }, [])
  return (
    <Page title={t(account.phoneMasked ? 'linked' : 'signedInTitle')} back="/">
      <div className="linked">
        <Friend size={96} />
        <p>
          <AccountLabel account={account} />
        </p>
        {account.name && (
          <p>
            {account.name}
            {account.city ? '، ' + account.city : ''}
          </p>
        )}
        {account.hasWhatsAppHistory && <p>{t('welcomeBack')}</p>}
        <button className="button" onClick={goHome}>
          {t('startNow')}
        </button>
      </div>
    </Page>
  )
}

export function AccountLabel({ account }: { account: Account }) {
  const { t } = usePrefs()
  return account.phoneMasked
    ? t('linkedAs', { phone: account.phoneMasked })
    : t('signedInAs', { email: '\u2066' + (account.emailMasked ?? '') + '\u2069' })
}

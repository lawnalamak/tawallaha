import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, isValidSession, ROLE_LABELS, type Session } from '../../../../../shared/contracts/admin/index.js'
import logo from '../assets/friend.webp'
import type { Backend } from '../backend/types.js'
import { useI18n } from '../lib/i18n.js'
import { InviteForm } from './invite.js'

export type Notice = 'signedOut' | 'unconfirmed' | 'expired' | 'idle' | 'lost' | 'changed'

const NOTICES: Record<Notice, [string, string]> = {
  signedOut: ['تم تسجيل الخروج.', 'You are signed out.'],
  unconfirmed: ['خرجت من هذا الجهاز، لكن لم يتأكد إنهاء الجلسة على الخادم.', 'Signed out on this device, but the server has not confirmed it.'],
  expired: ['انتهت مدة الجلسة. سجّل الدخول من جديد.', 'Your session expired. Sign in again.'],
  idle: ['أُغلقت الجلسة لعدم النشاط.', 'Signed out after inactivity.'],
  lost: ['انتهت الجلسة أو أُلغيت. سجّل الدخول من جديد.', 'Your session ended or was revoked. Sign in again.'],
  changed: ['تغيّر الحساب في هذا المتصفح. سجّل الدخول من جديد.', 'The account changed in this browser. Sign in again.'],
}

const ERRORS: Record<string, [string, string]> = {
  bad_credentials: ['البريد أو كلمة المرور غير صحيحة.', 'Wrong email or password.'],
  bad_code: ['رمز التحقق غير صحيح.', 'Wrong verification code.'],
  expired: ['انتهت صلاحية خطوة التحقق. أدخل بياناتك من جديد.', 'The verification step expired. Sign in again.'],
  locked: ['محاولات كثيرة. انتظر ربع ساعة ثم حاول مجددًا.', 'Too many attempts. Wait 15 minutes and try again.'],
  offline: ['تعذر الاتصال بالخادم. لم يتم تسجيل الدخول.', 'Cannot reach the server. You are not signed in.'],
  server: ['أعاد الخادم ردًا غير صالح. لم يتم تسجيل الدخول.', 'The server sent an invalid answer. You are not signed in.'],
}

export function ScreenFrame({ tools, testId, children }: { tools: ReactNode; testId: string; children: ReactNode }) {
  const { L } = useI18n()
  return (
    <main className="auth" data-testid={testId}>
      <div className="auth-tools">{tools}</div>
      <section className="auth-card">
        <img className="logo" src={logo} alt={L('تولاها', 'Tawallaha')} width={88} height={88} />
        <h1>{L('لوحة إدارة تولاها', 'Tawallaha Admin')}</h1>
        {children}
      </section>
    </main>
  )
}

interface Props {
  backend: Backend
  notice?: Notice
  tools: ReactNode
  onSignedIn: (session: Session) => void
  /** Resolves once an earlier sign-out has been answered, so its late reply cannot end the new session. */
  settle: () => Promise<unknown>
}

/** An invitation link carries its token in the fragment, which browsers do not send to servers. */
const linkToken = () => /^#\/invite\/([\w-]+)$/.exec(location.hash)?.[1] ?? ''

export function LoginScreen({ backend, notice, tools, onSignedIn, settle }: Props) {
  const { api, demo } = backend
  const { L, lang } = useI18n()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [challengeId, setChallengeId] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState(linkToken)
  const [inviting, setInviting] = useState(token !== '')
  const [activated, setActivated] = useState(false)

  // The invitation token is taken out of the address bar as soon as it has been read. A link opened into a tab that
  // already shows this screen changes only the fragment, so nothing reloads and it has to be watched for.
  useEffect(() => {
    const take = () => {
      const found = linkToken()
      if (location.hash.startsWith('#/invite')) history.replaceState(null, '', '#/')
      if (!found) return
      setToken(found)
      setActivated(false)
      setInviting(true)
    }
    take()
    addEventListener('hashchange', take)
    return () => removeEventListener('hashchange', take)
  }, [])
  const leaveInvite = (done: boolean) => {
    setToken('')
    setActivated(done)
    setInviting(false)
  }

  const restart = () => {
    setChallengeId(undefined)
    setCode('')
    setPassword('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    setActivated(false)
    try {
      if (!challengeId) {
        await settle()
        const challenge = await api.login(email.trim(), password)
        if (typeof challenge?.challengeId !== 'string') throw new ApiError('server')
        setChallengeId(challenge.challengeId)
        setPassword('')
      } else {
        const session: unknown = await api.verifyCode(challengeId, code)
        if (!isValidSession(session, Date.now())) throw new ApiError('server')
        onSignedIn(session)
        return
      }
    } catch (failure) {
      const reason = failure instanceof ApiError && failure.code in ERRORS ? failure.code : 'server'
      setError(reason)
      setCode('')
      if (reason === 'expired' || reason === 'locked') restart()
    }
    setBusy(false)
  }

  const demoCode = challengeId ? demo?.code(challengeId) : undefined
  return (
    <ScreenFrame tools={tools} testId="login">
      {demo && <p className="auth-demo"><b>{L('وضع تجريبي منفصل', 'Separate demo mode')}</b> — {L('حسابات وبيانات مولّدة، بلا خادم. لا تكتب كلمة مرور حقيقية.', 'Generated accounts and data, no server. Do not type a real password.')}</p>}
      {activated && !error && <p className="callout" role="status">{L('تم تفعيل الحساب. ادخل ببريدك وكلمة المرور واستخدم الرمز التالي عند تغيّره في تطبيق المصادقة.', 'Account activated. Now sign in with your email, password and verification code.')}</p>}
      {notice && !activated && !inviting && !error && <p className="callout" role="status">{L(...NOTICES[notice])}</p>}
      {error && <p className="callout bad" role="alert">{L(...ERRORS[error]!)}</p>}
      {inviting ? <InviteForm key={token} backend={backend} initialToken={token} onDone={() => leaveInvite(true)} onBack={() => leaveInvite(false)} /> : <form onSubmit={submit}>
        {!challengeId ? (
          <>
            {demo && (
              <label>
                {L('حساب تجريبي', 'Demo account')}
                <select
                  value={demo.accounts.some((a) => a.email === email) ? email : ''}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setPassword(e.target.value ? demo.password : '')
                  }}
                >
                  <option value="">{L('اختر دورًا لتعبئة بياناته', 'Pick a role to fill in')}</option>
                  {demo.accounts.map((a) => <option key={a.email} value={a.email}>{ROLE_LABELS[a.role][lang]}</option>)}
                </select>
              </label>
            )}
            <label>
              {L('البريد الإلكتروني', 'Email')}
              <input type="email" dir="ltr" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              {L('كلمة المرور', 'Password')}
              <input type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {demo && <p className="muted">{L('كلمة المرور التجريبية:', 'Demo password:')} <code dir="ltr">{demo.password}</code></p>}
            <button className="primary" disabled={busy}>{L('متابعة', 'Continue')}</button>
            <button type="button" disabled={busy} onClick={() => { setError(undefined); setPassword(''); setInviting(true) }}>{L('تفعيل الحساب لأول مرة', 'Activate your account')}</button>
          </>
        ) : (
          <>
            <p>{L('الخطوة الثانية: أدخل الرمز المكوّن من ٦ أرقام من تطبيق المصادقة.', 'Step two: enter the 6-digit code from your authenticator app.')}</p>
            <label>
              {L('رمز التحقق', 'Verification code')}
              <input key="code" inputMode="numeric" dir="ltr" autoComplete="one-time-code" autoFocus required pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </label>
            {demoCode && <p className="muted">{L('رمز تجريبي (بدل تطبيق المصادقة):', 'Demo code (instead of an app):')} <code dir="ltr" data-testid="demo-code">{demoCode}</code></p>}
            <button className="primary" disabled={busy || code.length !== 6}>{L('تحقق ودخول', 'Verify and sign in')}</button>
            <button type="button" disabled={busy} onClick={() => { restart(); setError(undefined) }}>{L('رجوع', 'Back')}</button>
          </>
        )}
      </form>}
    </ScreenFrame>
  )
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, isTotpSecret, MIN_PASSWORD, otpauthUri, TOTP_ISSUER, type Enrollment } from '../../../../../shared/contracts/admin/index.js'
import type { Backend } from '../backend/types.js'
import { useI18n } from '../lib/i18n.js'
import { QrCode } from './qr.js'

/** The key never stays on screen longer than this, whatever the server says. */
const MAX_KEY_MS = 10 * 60_000

const ERRORS: Record<string, [string, string]> = {
  bad_invite: ['الدعوة غير صالحة أو انتهت أو استُخدمت. اطلب دعوة جديدة من المالك.', 'This invitation is invalid, expired or already used. Ask the owner for a new one.'],
  weak_password: [`كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD} خانة.`, `The password needs at least ${MIN_PASSWORD} characters.`],
  mismatch: ['كلمتا المرور غير متطابقتين.', 'The passwords do not match.'],
  bad_code: ['رمز التحقق غير صحيح.', 'Wrong verification code.'],
  expired: ['انتهت صلاحية خطوة التفعيل، وأُزيل مفتاحها. ابدأ من جديد.', 'The activation step expired and its key was removed. Start again.'],
  locked: ['محاولات كثيرة. حاول لاحقًا.', 'Too many attempts. Try later.'],
  offline: ['تعذر الاتصال بالخادم. لم يتم التفعيل.', 'Cannot reach the server. Not activated.'],
  server: ['أعاد الخادم ردًا غير صالح. لم يتأكد التفعيل.', 'The server sent an invalid answer. Activation not confirmed.'],
}

const isEnrollment = (value: Enrollment | undefined): value is Enrollment =>
  typeof value?.enrollmentId === 'string' && typeof value.email === 'string' && value.expiresInSeconds > 0 && isTotpSecret(value.secret)

interface Props {
  backend: Backend
  initialToken: string
  onDone: () => void
  onBack: () => void
}

/**
 * Activation of an invitation issued by the owner: choose a password, then enrol the second factor.
 * The authenticator secret lives only in this component's state: never stored, logged or sent anywhere,
 * and dropped when activation finishes, expires or is abandoned.
 */
export function InviteForm({ backend: { api, demo }, initialToken, onDone, onBack }: Props) {
  const { L } = useI18n()
  const [token, setToken] = useState(initialToken)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  const [enrollment, setEnrollment] = useState<Enrollment>()
  const [manual, setManual] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  /** Id of the enrolment the server is still holding a secret for, if any. */
  const open = useRef<string | undefined>(undefined)
  const deadline = useRef(0)
  const mounted = useRef(true)

  const forget = useCallback(() => {
    open.current = undefined
    setEnrollment(undefined)
    setManual(false)
    setCode('')
  }, [])
  const cancel = useCallback(() => {
    // Best effort: if this does not arrive, the server's own expiry removes the secret.
    if (open.current) api.cancelEnrollment(open.current).catch(() => {})
    forget()
  }, [api, forget])

  useEffect(() => {
    mounted.current = true
    // A page kept in the back/forward cache would otherwise come back with the secret still on it.
    addEventListener('pagehide', cancel)
    return () => {
      mounted.current = false
      removeEventListener('pagehide', cancel)
      cancel()
    }
  }, [cancel])

  useEffect(() => {
    if (!enrollment) return
    const check = () => {
      if (Date.now() < deadline.current) return
      cancel()
      setError('expired')
    }
    check()
    const clock = setInterval(check, 1_000)
    return () => clearInterval(clock)
  }, [enrollment, cancel])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(undefined)
    if (!enrollment && password !== again) return setError('mismatch')
    setBusy(true)
    const confirming = enrollment?.enrollmentId
    try {
      if (!confirming) {
        const next = await api.acceptInvite(token.trim(), password)
        if (!isEnrollment(next)) throw new ApiError('server')
        if (!mounted.current) return void api.cancelEnrollment(next.enrollmentId).catch(() => {})
        open.current = next.enrollmentId
        deadline.current = Date.now() + Math.min(next.expiresInSeconds * 1000, MAX_KEY_MS)
        setEnrollment(next)
        setPassword('')
        setAgain('')
      } else {
        await api.confirmEnrollment(confirming, code)
        forget()
        setToken('')
        onDone()
        return
      }
    } catch (failure) {
      // A refusal for a step that has meanwhile expired says nothing new.
      if (!confirming || open.current === confirming) {
        const reason = failure instanceof ApiError && failure.code in ERRORS ? failure.code : 'server'
        setError(reason)
        setCode('')
        if (reason === 'expired') forget()
      }
    }
    setBusy(false)
  }

  const demoInvites = demo?.invites() ?? []
  const demoCode = enrollment ? demo?.code(enrollment.enrollmentId) : undefined
  return (
    <>
      {error && <p className="callout bad" role="alert">{L(...ERRORS[error]!)}</p>}
      <form onSubmit={submit}>
        {!enrollment ? (
          <>
            {demo && (
              <label>
                {L('دعوة تجريبية (بدل رسالة البريد)', 'Demo invitation (instead of the email)')}
                <select value={demoInvites.some((i) => i.token === token) ? token : ''} onChange={(e) => setToken(e.target.value)}>
                  <option value="">{demoInvites.length ? L('اختر دعوة معلقة', 'Pick a pending invitation') : L('لا توجد دعوات معلقة', 'No pending invitations')}</option>
                  {demoInvites.map((i) => <option key={i.token} value={i.token}>{i.email}</option>)}
                </select>
              </label>
            )}
            <label>
              {L('رمز الدعوة', 'Invitation code')}
              <input dir="ltr" autoComplete="off" spellCheck={false} required value={token} onChange={(e) => setToken(e.target.value)} />
            </label>
            <label>
              {L('كلمة مرور جديدة', 'New password')}
              <input type="password" dir="ltr" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label>
              {L('تأكيد كلمة المرور', 'Confirm password')}
              <input type="password" dir="ltr" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </label>
            <button className="primary" disabled={busy}>{L('متابعة', 'Continue')}</button>
          </>
        ) : (
          <>
            <p>{L('امسح الرمز بتطبيق المصادقة، ثم أدخل الرمز المكوّن من ٦ أرقام الظاهر فيه.', 'Scan the code with your authenticator app, then enter the 6-digit code it shows.')}</p>
            <p className="muted"><bdi dir="ltr">{enrollment.email}</bdi></p>
            <QrCode text={otpauthUri(enrollment.email, enrollment.secret)} label={L('رمز QR لإضافة الحساب إلى تطبيق المصادقة', 'QR code that adds the account to an authenticator app')} />
            <button type="button" aria-expanded={manual} onClick={() => setManual(!manual)}>{manual ? L('إخفاء المفتاح', 'Hide the key') : L('تعذر المسح؟ أدخل المفتاح يدويًا', 'Cannot scan? Enter the key by hand')}</button>
            {manual && (
              <dl className="totp-manual">
                <dt>{L('اسم الحساب', 'Account')}</dt><dd><bdi dir="ltr">{enrollment.email}</bdi></dd>
                <dt>{L('الجهة', 'Issuer')}</dt><dd><bdi dir="ltr">{TOTP_ISSUER}</bdi></dd>
                <dt>{L('المفتاح (على أساس الوقت)', 'Key (time based)')}</dt><dd><code dir="ltr" data-testid="totp-secret">{enrollment.secret.match(/.{1,4}/g)!.join(' ')}</code></dd>
              </dl>
            )}
            <label>
              {L('رمز التحقق', 'Verification code')}
              <input key="code" inputMode="numeric" dir="ltr" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </label>
            {demoCode && <p className="muted">{L('رمز تجريبي (بدل تطبيق المصادقة):', 'Demo code (instead of an app):')} <code dir="ltr" data-testid="demo-code">{demoCode}</code></p>}
            <button className="primary" disabled={busy || code.length !== 6}>{L('تفعيل الحساب', 'Activate account')}</button>
          </>
        )}
        <button type="button" disabled={busy} onClick={onBack}>{enrollment ? L('إلغاء التفعيل', 'Cancel activation') : L('رجوع', 'Back')}</button>
      </form>
    </>
  )
}

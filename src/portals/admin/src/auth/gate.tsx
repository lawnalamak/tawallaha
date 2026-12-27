import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, isValidSession, type AdminApi, type Session } from '../../../../../shared/contracts/admin/index.js'
import { activity } from '../api/activity.js'
import type { Backend } from '../backend/types.js'
import { useI18n } from '../lib/i18n.js'
import { prefs } from '../lib/store.js'
import { LoginScreen, ScreenFrame, type Notice } from './login.js'
import { watchSession } from './watch.js'

export const IDLE_MS = 30 * 60_000
/** How often a live session, its role and its permissions are re-checked. */
export const CHECK_MS = 15_000
const RETRY_MS = 5_000
/** A check that is not answered in this time counts as failed. */
export const VERIFY_MS = 8_000

/** A change in any of these discards every screen and reloads it from scratch. */
const identity = (s: Session) => `${s.staffId}|${s.role}|${[...s.permissions].sort().join(',')}`

type State =
  | { status: 'checking' }
  | { status: 'unavailable' }
  | { status: 'anonymous'; notice?: Notice }
  /** `held`: the session could not be re-checked, so nothing loaded under it may be shown. */
  | { status: 'in'; session: Session; held: boolean }

/** Answers that mean "you have no session". Anything else means the server could not be asked. */
const NO_SESSION = ['unauthenticated', 'forbidden', 'expired', 'mfa_required']

export interface SignedIn {
  api: AdminApi
  session: Session
  /** Re-reads identity and permissions from the server. */
  revalidate: () => void
  signOut: () => void
}

interface Props {
  backend: Backend
  tools: ReactNode
  children: (signedIn: SignedIn) => ReactNode
}

/** Nothing behind this component renders, and no data is requested, without a valid session. */
export function AuthGate({ backend, tools, children }: Props) {
  const { L } = useI18n()
  const raw = backend.api
  const [state, setState] = useState<State>({ status: 'checking' })
  // Last input in any tab. The copy in memory keeps the idle lock working when storage is blocked.
  const active = useRef(Date.now())
  const markActive = useCallback(() => {
    active.current = Date.now()
    prefs.set('activeAt', active.current)
  }, [])

  // Bumped whenever the session on screen changes or is put on hold; older answers are then ignored.
  const generation = useRef(0)
  const checking = useRef(-1)
  const again = useRef(false)
  const enter = useCallback((next: State) => {
    generation.current++
    setState(next)
  }, [])

  const leaving = useRef<Promise<unknown>>(Promise.resolve())
  const settle = useCallback(() => leaving.current, [])

  /** Ends the session on screen first, then tells the server. */
  const end = useCallback(
    (notice: Notice) => {
      prefs.set('logoutPending', true)
      enter({ status: 'anonymous', notice })
      leaving.current = raw.logout().then(
        () => prefs.set('logoutPending', false),
        (error: unknown) => {
          if (error instanceof ApiError && error.code === 'unauthenticated') prefs.set('logoutPending', false)
          else setState((s) => (s.status === 'anonymous' ? { ...s, notice: 'unconfirmed' } : s))
        },
      )
    },
    [raw, enter],
  )
  /** Only a session that is still on screen can be lost: the reason for an earlier sign-out is kept. */
  const lost = useCallback((notice: Notice) => {
    generation.current++
    setState((s) => (s.status === 'in' ? { status: 'anonymous', notice } : s))
  }, [])
  const hold = useCallback(() => {
    generation.current++
    setState((s) => (s.status === 'in' ? { ...s, held: true } : s))
  }, [])

  /** Re-reads identity, role and permissions. Only one check runs at a time, so an older answer cannot win. */
  const revalidate = useCallback(() => {
    const era = generation.current
    if (checking.current === era) {
      again.current = true
      return
    }
    checking.current = era
    again.current = false
    const deadline = setTimeout(() => {
      if (era === generation.current) hold()
    }, VERIFY_MS)
    raw
      .session()
      .finally(() => clearTimeout(deadline))
      .then(
        (session) => {
          if (era !== generation.current) return
          if (!isValidSession(session, Date.now())) return lost('lost')
          setState((s) => {
            if (s.status !== 'in') return s
            // Someone else signed in from another tab: drop everything that belonged to the previous person.
            if (session.staffId !== s.session.staffId) return { status: 'anonymous', notice: 'changed' }
            return !s.held && JSON.stringify(s.session) === JSON.stringify(session) ? s : { status: 'in', session, held: false }
          })
        },
        (error: unknown) => {
          if (era !== generation.current) return
          if (error instanceof ApiError && NO_SESSION.includes(error.code)) lost('lost')
          else hold()
        },
      )
      .finally(() => {
        if (checking.current !== era) return
        checking.current = -1
        if (again.current && era === generation.current) revalidate()
      })
  }, [raw, lost, hold])

  const api = useMemo(
    () =>
      watchSession(raw, () => {
        const era = generation.current
        return (code) => {
          if (era !== generation.current) return
          if (code === 'unauthenticated') lost('lost')
          // The request may have failed because the connection, the session or the role is gone: ask.
          else if (code === 'offline' || code === 'server' || code === 'forbidden') revalidate()
        }
      }),
    [raw, lost, revalidate],
  )

  const boot = useCallback(async () => {
    enter({ status: 'checking' })
    const era = generation.current
    let next: State
    try {
      // A sign-out that never reached the server is finished before anything is restored.
      if (prefs.get('logoutPending', false)) {
        await raw.logout().catch((error: unknown) => {
          if (!(error instanceof ApiError && error.code === 'unauthenticated')) throw error
        })
        prefs.set('logoutPending', false)
      }
      const session: unknown = await raw.session()
      next = isValidSession(session, Date.now()) ? { status: 'in', session, held: false } : { status: 'anonymous' }
    } catch (error) {
      next = error instanceof ApiError && NO_SESSION.includes(error.code) ? { status: 'anonymous' } : { status: 'unavailable' }
    }
    if (era !== generation.current) return
    if (next.status === 'in') markActive()
    enter(next)
  }, [raw, markActive, enter])
  useEffect(() => void boot(), [boot])
  useEffect(() => {
    if (state.status !== 'unavailable') return
    const retry = () => void boot()
    addEventListener('online', retry)
    return () => removeEventListener('online', retry)
  }, [state.status, boot])

  const staffId = state.status === 'in' ? state.session.staffId : undefined
  const held = state.status === 'in' && state.held
  useEffect(() => {
    if (!staffId) return
    const offline = () => hold()
    const online = () => revalidate()
    addEventListener('offline', offline)
    addEventListener('online', online)
    // The connection may have dropped before this subscription.
    if (!navigator.onLine) hold()
    const poll = setInterval(revalidate, held ? RETRY_MS : CHECK_MS)
    return () => {
      removeEventListener('offline', offline)
      removeEventListener('online', online)
      clearInterval(poll)
    }
  }, [staffId, held, hold, revalidate])

  const expiresAt = state.status === 'in' ? state.session.expiresAt : undefined
  useEffect(() => {
    if (!staffId || !expiresAt) return
    const idle = () => Date.now() - Math.max(active.current, prefs.get('activeAt', 0)) >= IDLE_MS
    const touch = () => {
      // A tab woken after the idle limit must not count the wake-up click as activity.
      if (idle()) return end('idle')
      // The server hears of it with the next request: see api/activity.ts.
      activity.note()
      if (Date.now() - active.current >= 10_000) markActive()
    }
    const check = () => {
      if (Date.now() >= expiresAt) end('expired')
      else if (idle()) end('idle')
    }
    const wake = () => {
      check()
      if (document.visibilityState === 'visible') revalidate()
    }
    const clock = setInterval(check, 5_000)
    addEventListener('pointerdown', touch, true)
    addEventListener('keydown', touch, true)
    addEventListener('wheel', touch, { capture: true, passive: true })
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(clock)
      removeEventListener('pointerdown', touch, true)
      removeEventListener('keydown', touch, true)
      removeEventListener('wheel', touch, true)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [staffId, expiresAt, end, revalidate, markActive])

  if (state.status === 'checking') return <div className="empty" data-testid="checking">{L('جارٍ التحقق من الجلسة…', 'Checking your session…')}</div>
  if (state.status === 'unavailable')
    return (
      <ScreenFrame tools={tools} testId="unavailable">
        <p role="alert">{L('تعذر الوصول إلى الخادم. لن تُعرض أي بيانات قبل أن يتحقق الخادم من جلستك.', 'The server cannot be reached. No data is shown until it confirms your session.')}</p>
        <button className="primary" onClick={() => void boot()}>{L('إعادة المحاولة', 'Try again')}</button>
      </ScreenFrame>
    )
  if (state.status === 'anonymous')
    return (
      <LoginScreen
        backend={backend}
        notice={state.notice}
        tools={tools}
        settle={settle}
        onSignedIn={(session) => {
          prefs.set('logoutPending', false)
          activity.note()
          markActive()
          enter({ status: 'in', session, held: false })
        }}
      />
    )
  const signOut = () => {
    location.hash = '#/'
    end('signedOut')
  }
  // Every screen is unmounted, so its data is gone and must be fetched again after the role is confirmed.
  if (state.held)
    return (
      <ScreenFrame tools={tools} testId="unverified">
        <p role="alert">{L('تعذر التحقق من جلستك، فأُخفيت البيانات. ستعود بعد أن يؤكد الخادم هويتك ودورك.', 'Your session cannot be checked, so data is hidden. It returns once the server confirms who you are and your role.')}</p>
        <button className="primary" onClick={revalidate}>{L('إعادة المحاولة', 'Try again')}</button>
        <button onClick={signOut}>{L('خروج', 'Sign out')}</button>
      </ScreenFrame>
    )
  return <Fragment key={identity(state.session)}>{children({ api, session: state.session, revalidate, signOut })}</Fragment>
}

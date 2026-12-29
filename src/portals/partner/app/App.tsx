import { forgetList } from './listPlace'
import { LockKeyhole } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../../../../shared/contracts/partner'
import { Auth } from '../features/Auth'
import { Account } from '../features/Account'
import { Assistant } from '../features/assistant/Assistant'
import { Business } from '../features/business/Business'
import { Home } from '../features/Home'
import { Invite } from '../features/Invite'
import { Notifications } from '../features/Notifications'
import { RequestDetail } from '../features/requests/RequestDetail'
import { RequestList } from '../features/requests/RequestList'
import { Tasks } from '../features/tasks/Tasks'
import { OfferPage } from '../features/requests/OfferPage'
import { Button, ErrorState, Skeleton } from '../ui/core'
import { AppContext, useApp, useData, WorkspaceContext } from './context'
import { rememberDestination, takeDestination } from './destination'
import { parseHash, replace, useRoute } from './router'
import { guard, guardDispatch, identity, sessionReader } from './sessionGuard'
import { Shell, useSignOut } from './Shell'

export function App() {
  const { gateway } = useApp()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [failure, setFailure] = useState<unknown>(null)
  /** Set when data was refused with 401: nothing is shown until the session is confirmed. */
  const [lock, setLock] = useState<{ who: string; checked: boolean } | null>(null)
  const route = useRoute()
  const read = useMemo(
    () =>
      sessionReader(
        () => gateway.session(),
        (next) => {
          setSession((last) =>
            last && identity(last) === identity(next) && last.expiresAt === next?.expiresAt
              ? last
              : next,
          )
          setFailure(null)
          setLock((held) => (held?.who === identity(next) ? held : null))
        },
      ),
    [gateway],
  )
  /** Resolves with the session it read, or null when there is none or it could not be read. */
  const refresh = useCallback(async () => {
    try {
      return await read()
    } catch (error) {
      setFailure(error)
      return null
    }
  }, [read])
  const refuse = useCallback(
    async (who: string) => {
      setLock({ who, checked: false })
      await refresh()
      setLock((held) => (held?.who === who ? { who, checked: true } : held))
    },
    [refresh],
  )
  useEffect(() => {
    void refresh()
    const stop = gateway.subscribe(() => void refresh())
    addEventListener('online', refresh)
    return () => {
      stop()
      removeEventListener('online', refresh)
    }
  }, [gateway, refresh])

  const signedOut = session === null
  const path = route.path.join('/')
  /** The business whose screens were last up here, and the one whose session ended. */
  const shown = useRef<string | undefined>(undefined)
  const ended = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!signedOut) return
    ended.current = shown.current ?? ended.current
    shown.current = undefined
    rememberDestination(location.hash, Date.now(), ended.current)
    ended.current = undefined
  }, [signedOut, path])
  const business = session?.businessId
  useEffect(() => {
    if (business) shown.current = business
  }, [business])
  // Once someone is in, take them where they were heading.
  const who = session ? `${session.businessId}:${session.employeeId}` : null
  useEffect(() => {
    if (!who) return
    const saved = takeDestination(Date.now(), business)
    const [page] = parseHash(location.hash).path
    const atDoor = !page || page === 'login' || page === 'register'
    if (saved && atDoor) replace(saved)
    else if (page && atDoor) replace('')
  }, [who])

  if (session === undefined)
    return (
      <main className="main" id="main">
        {failure ? <ErrorState error={failure} retry={refresh} /> : <Skeleton />}
      </main>
    )
  if (!session) {
    const [page] = route.path
    const signup = page === 'register' || page === 'join'
    return <Auth register={signup} onSignedIn={refresh} />
  }
  const bound = identity(session)!
  if (lock?.who === bound)
    return (
      <Locked
        checked={lock.checked}
        retry={() => {
          setLock(null)
          void refresh()
        }}
      />
    )
  // A different account or role remounts everything so nothing from the previous one stays on screen.
  return <Bound key={bound} who={bound} session={session} read={read} refuse={refuse} />
}

/** The signed-in screens only ever see a gateway tied to the identity they were drawn for. */
function Bound({
  who,
  session,
  read,
  refuse,
}: {
  who: string
  session: Session
  read: () => Promise<Session | null>
  refuse: (who: string) => void
}) {
  const app = useApp()
  const gateway = useMemo(
    () => guard(app.gateway, who, read, () => refuse(who)),
    [app.gateway, who, read, refuse],
  )
  const dispatch = useMemo(
    () => guardDispatch(app.dispatch, who, read, () => refuse(who)),
    [app.dispatch, who, read, refuse],
  )
  return (
    <AppContext.Provider value={{ ...app, gateway, dispatch }}>
      <SignedIn session={session} />
    </AppContext.Provider>
  )
}

function Locked({ checked, retry }: { checked: boolean; retry: () => void }) {
  const { t } = useApp()
  const signOut = useSignOut()
  return (
    <main className="main" id="main">
      {checked ? (
        <div className="empty" role="alert">
          <LockKeyhole aria-hidden />
          <h1>{t.common.lockedTitle}</h1>
          <p>{t.common.lockedBody}</p>
          <div className="row">
            <Button variant="primary" onClick={retry}>
              {t.common.retry}
            </Button>
            <Button variant="ghost" onClick={signOut}>
              {t.common.signOut}
            </Button>
          </div>
        </div>
      ) : (
        <Skeleton />
      )}
    </main>
  )
}

function SignedIn({ session }: { session: Session }) {
  const { dispatch } = useApp()
  const { data, error, retry } = useData((g) => g.workspace(), [])
  const team = useData(() => dispatch.snapshot(), [dispatch])
  const route = useRoute()
  const [page, id, sub] = route.path
  useEffect(() => {
    scrollTo(0, 0)
    if (page !== 'requests') forgetList()
  }, [page, id, sub])

  // Both are waited for, so buttons do not appear or vanish a moment after the screen.
  if (!data || (team.data === undefined && !team.error))
    return (
      <main className="main" id="main">
        {error ? <ErrorState error={error} retry={retry} /> : <Skeleton />}
      </main>
    )
  const screen =
    page === 'invite' && id ? (
      <Invite key={id} code={id} />
    ) : page === 'requests' ? (
      id ? (
        sub === 'offer' ? (
          <OfferPage key={id} id={id} />
        ) : (
          <RequestDetail key={id} id={id} />
        )
      ) : (
        <RequestList />
      )
    ) : page === 'tasks' ? (
      <Tasks />
    ) : page === 'account' ? (
      <Account />
    ) : page === 'assistant' ? (
      <Assistant />
    ) : page === 'business' ? (
      <Business section={id} />
    ) : page === 'notifications' ? (
      <Notifications />
    ) : (
      <Home />
    )
  return (
    <WorkspaceContext.Provider
      value={{ ws: data, role: session.role, employeeId: session.employeeId, team: team.data ?? null }}
    >
      <Shell>{screen}</Shell>
    </WorkspaceContext.Provider>
  )
}

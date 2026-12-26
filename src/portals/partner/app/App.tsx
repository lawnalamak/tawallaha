import { useCallback, useEffect, useState } from 'react'
import type { Session } from '../../../../shared/contracts/partner'
import { Auth } from '../features/Auth'
import { Assistant } from '../features/assistant/Assistant'
import { Business } from '../features/business/Business'
import { Home } from '../features/Home'
import { Invite } from '../features/Invite'
import { Notifications } from '../features/Notifications'
import { RequestDetail } from '../features/requests/RequestDetail'
import { RequestList } from '../features/requests/RequestList'
import { OfferPage } from '../features/requests/OfferPage'
import { ErrorState, Skeleton } from '../ui/core'
import { useApp, useData, WorkspaceContext } from './context'
import { rememberDestination, takeDestination } from './destination'
import { parseHash, replace, useRoute } from './router'
import { Shell } from './Shell'

export function App() {
  const { gateway } = useApp()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [failure, setFailure] = useState<unknown>(null)
  const route = useRoute()
  const refresh = useCallback(async () => {
    try {
      setSession(await gateway.session())
      setFailure(null)
    } catch (error) {
      setFailure(error)
    }
  }, [gateway])
  useEffect(() => {
    void refresh()
    return gateway.subscribe(() => void refresh())
  }, [gateway, refresh])

  const signedOut = session === null
  const path = route.path.join('/')
  useEffect(() => {
    if (signedOut) rememberDestination(location.hash)
  }, [signedOut, path])
  // Once someone is in, take them where they were heading.
  const who = session ? `${session.businessId}:${session.employeeId}` : null
  useEffect(() => {
    if (!who) return
    const saved = takeDestination()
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
  if (!session) return <Auth register={route.path[0] === 'register'} onSignedIn={refresh} />
  // A different account remounts everything so nothing from the previous one stays on screen.
  return <SignedIn key={`${session.businessId}:${session.employeeId}`} session={session} />
}

function SignedIn({ session }: { session: Session }) {
  const { data, error, retry } = useData((g) => g.workspace(), [])
  const route = useRoute()
  const [page, id, sub] = route.path
  useEffect(() => {
    scrollTo(0, 0)
  }, [page, id, sub])

  if (!data)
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
    <WorkspaceContext.Provider value={{ ws: data, role: session.role, employeeId: session.employeeId }}>
      <Shell>{screen}</Shell>
    </WorkspaceContext.Provider>
  )
}

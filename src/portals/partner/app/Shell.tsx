import { useVoice, VoiceStatus } from '../voice'
import { Bell, CircleUserRound, House, Inbox, ListChecks, LogOut } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Brand, LanguageButton } from '../features/Brand'
import { forgetStored } from '../features/EmailCode'
import { forgetDrafts } from '../features/requests/useOfferSend'
import { SimulationBar } from '../features/SimulationBar'
import { DutyBar, useBranchLabel } from '../features/DutyBar'
import { clearSystemAlerts, useArrivals } from './alerts'
import { NATIVE, SIMULATOR } from './mode'
import { API_BASE } from '../data/apiBase'
import { Button } from '../ui/core'
import { errorText, useApp, useData, useWorkspace } from './context'
import { forgetDestination } from './destination'
import { href, navigate, useRoute } from './router'

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    addEventListener('online', update)
    addEventListener('offline', update)
    return () => {
      removeEventListener('online', update)
      removeEventListener('offline', update)
    }
  }, [])
  return online
}

export function useSignOut() {
  const { gateway, t, toast } = useApp()
  return async function signOut() {
    try {
      await gateway.signOut()
    } catch (error) {
      // The session may still be open: say so instead of showing a signed-out screen.
      return toast(`${t.common.signOutFailed} ${errorText(t, error)}`, true)
    }
    void clearSystemAlerts()
    forgetStored()
    forgetDrafts()
    navigate('login')
    forgetDestination()
  }
}

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useApp()
  const signOut = useSignOut()
  const { ws, team, employeeId } = useWorkspace()
  const [page = ''] = useRoute().path
  const online = useOnline()
  useArrivals()
  const waiting = useData((g) => g.dashboard(), []).data?.counts.awaiting_reply ?? 0
  const unread = ws.notifications.filter((n) => !n.read).length
  const branch = useBranchLabel()
  const mine =
    team?.items.filter((i) => i.employeeId === employeeId && i.progress !== 'closed').length ?? 0
  // Business pages and the assistant are reached from the account.
  const current = ['business', 'assistant'].includes(page) ? 'account' : page
  const items = [
    { page: '', label: t.nav.home, Icon: House, count: 0 },
    { page: 'requests', label: t.nav.requests, Icon: Inbox, count: waiting },
    { page: 'tasks', label: t.nav.tasks, Icon: ListChecks, count: mine },
    { page: 'notifications', label: t.nav.notifications, Icon: Bell, count: unread },
    { page: 'account', label: t.nav.account, Icon: CircleUserRound, count: 0 },
  ]
  const links = (size: number) =>
    items.map(({ page: to, label, Icon, count }) => (
      <a key={to} href={href(to)} aria-current={current === to ? 'page' : undefined}>
        <Icon size={size} aria-hidden />
        <span>{label}</span>
        {count > 0 && <span className="count">{count > 99 ? '99+' : count}</span>}
      </a>
    ))
  return (
    <>
      <a
        href="#main"
        className="sr-only"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        {t.app.skip}
      </a>
      {SIMULATOR && <SimulationBar />}
      {!online && (
        <div className="banner" role="alert">
          {t.common.offlineBanner}
        </div>
      )}
      <div className="shell">
        <aside className="sidebar">
          <Brand />
          <nav className="nav" aria-label={t.nav.main}>
            {links(19)}
          </nav>
          <footer>
            <strong>{ws.business.name}</strong>
            <span className="muted small">{branch}</span>
            <LanguageButton />
            <Button compact variant="ghost" onClick={signOut}>
              <LogOut size={15} aria-hidden />
              {t.common.signOut}
            </Button>
          </footer>
        </aside>
        <div style={{ minWidth: 0 }}>
          <header className="topbar">
            <Brand />
            <div className="who">
              <strong>{ws.business.name}</strong>
              <span>{branch}</span>
            </div>
            <div className="row">
              <LanguageButton />
              <Button compact variant="ghost" onClick={signOut} aria-label={t.common.signOut}>
                <LogOut size={17} aria-hidden />
              </Button>
            </div>
          </header>
          <DutyBar />
          <main className="main" id="main" tabIndex={-1}>
            {/* The installed app asks for no call or microphone permission. */}
            {!SIMULATOR && !NATIVE && <Receiver key={ws.business.id} />}
            {children}
          </main>
        </div>
      </div>
      <nav className="tabbar" aria-label={t.nav.main}>
        {links(21)}
      </nav>
    </>
  )
}

function Receiver() {
  const { locale } = useApp()
  const { ws, role, employeeId } = useWorkspace()
  const line = useVoice()
  if (role !== 'owner') return null
  const ar = locale === 'ar'
  function receive() {
    const tab = crypto.randomUUID()
    const identity = [ws.business.id, employeeId, role].join(':')
    line.open(async input => {
      const res = await fetch(API_BASE + '/partner/v1/voice', { method:'POST', credentials:'include', headers:{
        'Content-Type':'application/json', 'x-partner-identity':identity,
      }, body:JSON.stringify({ ...input, tab }), signal:AbortSignal.timeout(8500) })
      if (!res.ok) throw Error('voice unavailable')
      return res.json()
    }, false)
  }
  return <section style={{ padding:'10px 14px', marginBottom:16, border:'1px solid #b4cbe4', borderRadius:14 }}>
    <VoiceStatus line={line} ar={ar} />
    {!line.active && <button className="btn compact" onClick={receive}>{ar ? 'استقبال مكالمة من تولاها' : 'Receive a Tawallaha call'}</button>}
    <small style={{display:'block',marginTop:6}}>{ar ? 'داخل البوابة فقط. أبقِ الصفحة مفتوحة. عند الرد يتصل المتصفحان مباشرة وقد يظهر عنوان الشبكة للطرف الآخر.' : 'Keep this page open. Answering connects both browsers directly and may reveal your IP address to the other party.'}</small>
  </section>
}

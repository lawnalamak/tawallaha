import { Switchboard } from './pages/pbx.js'
import { Live, LiveRequest } from './pages/live.js'
import { createBackend } from './backend/active.js'
import logo from './assets/friend.webp'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ROLE_LABELS, type Feature, type Permission } from '../../../../shared/contracts/admin/index.js'
import { AuthGate, type SignedIn } from './auth/gate.js'
import type { Backend } from './backend/types.js'
import { LangContext, useI18n, type Lang } from './lib/i18n.js'
import { href, useRoute } from './lib/router.js'
import { AppContext, prefs, useApp } from './lib/store.js'
import { AiPage } from './pages/ai.js'
import { Comms } from './pages/comms.js'
import { Dashboard } from './pages/dashboard.js'
import { Finance } from './pages/finance.js'
import { Coverage, PartnerPage, Partners } from './pages/partners.js'
import { UserPage, Users } from './pages/people.js'
import { Operations, RequestPage, Urgent } from './pages/requests.js'
import { StaffPage } from './pages/staff.js'
import { Support, TicketPage } from './pages/support.js'
import { SearchPage, System } from './pages/system.js'
import { Closed, Off, useShortReason, SourceNotice } from './ui/base.js'

/** `needs` names what the server says it has behind a screen; the overview and staff screens are always there. */
const NAV: [string, string, string, Permission, Feature?][] = [
  ['', 'نظرة عامة', 'Overview', 'dashboard.view'],
  ['requests', 'العمليات المباشرة', 'Live operations', 'requests.view', 'requests'],
  ['urgent', 'يحتاج تدخلًا', 'Needs action', 'requests.view', 'urgent'],
  ['users', 'الأفراد', 'People', 'users.view', 'users'],
  ['partners', 'الشركاء', 'Partners', 'partners.view', 'partners'],
  ['ai', 'حالة المساعد', 'Assistant status', 'ai.view', 'ai'],
  ['pbx', 'السنترال السحابي', 'Cloud PBX', 'comms.view'],
  ['comms', 'واتساب والرموز', 'WhatsApp and codes', 'comms.view', 'comms'],
  ['finance', 'أسعار العروض', 'Quoted prices', 'finance.view', 'finance'],
  ['support', 'الدعم والجودة', 'Support', 'support.view', 'support'],
  ['staff', 'الموظفون والصلاحيات', 'Staff and access', 'staff.view'],
  ['system', 'النظام', 'System', 'system.view', 'system'],
]

function Page({ parts }: { parts: string[] }) {
  const { L } = useI18n()
  const [section = '', id] = parts
  const { session, api } = useApp()
  if (section === 'pbx') return <Switchboard />
  if (session.basis === 'actual' && !session.unavailable?.system && api.live) {
    if (!section) return <Live section="home" />
    if (section === 'requests' && id) return <LiveRequest id={id} />
    if (section === 'comms' || section === 'support' || section === 'system' || section === 'ai' || section === 'finance')
      return <Live section={section} />
  }
  switch (section) {
    case '': return <Dashboard />
    case 'requests': return id ? <RequestPage id={id} /> : <Operations />
    case 'urgent': return <Urgent />
    case 'users': return id ? <UserPage id={id} /> : <Users />
    case 'partners': return id ? <PartnerPage id={id} /> : <Partners />
    case 'coverage': return <Coverage />
    case 'ai': return <AiPage />
    case 'comms': return <Comms />
    case 'finance': return <Finance />
    case 'support': return id ? <TicketPage id={id} /> : <Support />
    case 'staff': return <StaffPage />
    case 'system': return <System />
    case 'search': return <SearchPage />
    case 'invite': return <div className="empty">{L('أنت داخل بحساب آخر. اخرج أولًا ثم افتح رابط الدعوة من جديد.', 'You are signed in to another account. Sign out, then open the invitation link again.')}</div>
    default: return <div className="empty">{L('الصفحة غير موجودة', 'Page not found')}</div>
  }
}

interface ShellProps extends SignedIn {
  demo: Backend['demo']
  tools: ReactNode
}

function Shell({ api, session, revalidate, signOut, demo, tools }: ShellProps) {
  const { L, lang } = useI18n()
  const { parts, params } = useRoute()
  const [revision, setRevision] = useState(0)
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState('')
  const refresh = useCallback(() => setRevision((r) => r + 1), [])
  const [source, setSource] = useState(0)
  const sourceChanged = useCallback(() => setSource((s) => s + 1), [])

  // Permissions can change at runtime (role editor), so re-read the session after every mutation.
  useEffect(() => revalidate(), [revalidate, revision])
  useEffect(() => setMenu(false), [parts.join('/')])

  const app = useMemo(() => ({ api, session, can: (p: Permission) => session.permissions.includes(p), revision, refresh, source, sourceChanged }), [api, session, revision, refresh, source, sourceChanged])

  const current = NAV.find(([path]) => path === (parts[0] ?? '')) ?? (parts[0] === 'coverage' ? NAV[4] : undefined)
  const shortReason = useShortReason()
  // Closed only for someone who may see the screen; anyone else gets the server's refusal.
  const feature: Feature | undefined = parts[0] === 'coverage' ? 'coverage' : current?.[4]
  const closed = feature && current && app.can(current[3]) ? session.unavailable?.[feature] : undefined
  return (
    <AppContext.Provider value={app}>
      {demo && (
        <div className="demo-banner">
          <b>{L('بيانات تجريبية', 'DEMO DATA')}</b> — {L('لا تمثل أي عملاء أو أرقام حقيقية. اللوحة غير مربوطة بالخادم.', 'Not real customers or figures. No server is connected.')}
        </div>
      )}
      {!demo && session.basis !== 'actual' && (
        <div className="demo-banner" data-testid="basis">
          {session.basis === 'demo' ? L('الخادم يعلّم بياناته «تجريبية»: لا تمثل عملاء أو أرقامًا حقيقية.', 'The server labels its data DEMO: not real customers or figures.') : L('الخادم يعلّم بياناته «تقديرية».', 'The server labels its data as estimates.')}
        </div>
      )}
      {/* Where no records are read at all there is no index to ask about. */}
      {session.role === 'owner' && !!session.unavailable?.system && !(session.unavailable?.requests && session.unavailable.users) && <SourceNotice />}
      <div className="layout">
        <aside className={menu ? 'open' : ''}>
          <div className="brand"><img className="logo" src={logo} alt="" width={48} height={48} /><span>{L('تولاها', 'Tawallaha')} <small>{L('الإدارة', 'Admin')}</small></span></div>
          <nav aria-label={L('الأقسام', 'Sections')}>
            {NAV.filter(([path, , , p]) => path === 'pbx' ? !!api.switchboard && session.basis === 'actual' && app.can(p) && app.can('partners.view') && app.can('requests.view') : app.can(p) || (p === 'staff.view' && app.can('audit.view'))).map(([path, ar, en, , needs]) => {
              const off = needs && session.unavailable?.[needs]
              return off ? <Off key={path} className="nav-off" reason={shortReason(off)}>{L(ar, en)}</Off> : (
                <a key={path} href={`#/${path}`} className={(parts[0] ?? '') === path ? 'on' : ''} aria-current={(parts[0] ?? '') === path ? 'page' : undefined}>
                  {L(ar, en)}
                </a>
              )
            })}
          </nav>
        </aside>
        <main>
          <header className="top">
            <img className="logo top-logo" src={logo} alt={L('تولاها', 'Tawallaha')} width={40} height={40} />
            <button className="menu" aria-label={L('القائمة', 'Menu')} aria-expanded={menu} onClick={() => setMenu(!menu)}>☰</button>
            {!session.unavailable?.requests && <form role="search" onSubmit={(e) => { e.preventDefault(); location.hash = href('/search', { q: search }) }}>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('بحث موحد: رقم طلب، مدينة، جهة…', 'Search everything…')} aria-label={L('بحث موحد', 'Global search')} />
            </form>}
            <span className="who" data-testid="who"><b>{session.name}</b> <small>{ROLE_LABELS[session.role][lang]}</small></span>
            {tools}
            <button onClick={signOut}>{L('خروج', 'Sign out')}</button>
          </header>
          <div className="content">
            <h1>{parts[0] === 'search' ? `${L('نتائج البحث', 'Search results')}: ${params.q ?? ''}` : current ? L(current[1], current[2]) : L('غير موجود', 'Not found')}</h1>
            {closed ? <Closed why={closed} /> : <Page parts={parts} key={parts.join('/')} />}
          </div>
        </main>
      </div>
    </AppContext.Provider>
  )
}

/** Lives outside the signed-in screens, so it stays reachable while their data is hidden. */
function DemoNetwork({ demo }: { demo: NonNullable<Backend['demo']> }) {
  const { L } = useI18n()
  const [cut, setCut] = useState(false)
  return (
    <div className="demo-tools">
      <label>
        <input
          type="checkbox"
          checked={cut}
          onChange={(e) => {
            demo.setOffline(e.target.checked)
            setCut(e.target.checked)
            dispatchEvent(new Event(e.target.checked ? 'offline' : 'online'))
          }}
        /> {L('محاكاة انقطاع', 'Simulate offline')}
      </label>
    </div>
  )
}

export function Root() {
  const [lang, setLang] = useState<Lang>(() => prefs.get<Lang>('lang', 'ar'))
  const [theme, setTheme] = useState(() => prefs.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const [backend] = useState(createBackend)
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
    prefs.set('lang', lang)
  }, [lang])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    prefs.set('theme', theme)
  }, [theme])
  const tools = (
    <>
      <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button>
      <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={lang === 'ar' ? 'تبديل الوضع' : 'Toggle theme'}>{theme === 'dark' ? '☀' : '☾'}</button>
    </>
  )
  return (
    <LangContext.Provider value={lang}>
      {backend.demo && <DemoNetwork demo={backend.demo} />}
      <AuthGate backend={backend} tools={tools}>
        {(signedIn) => <Shell key={signedIn.session.staffId} {...signedIn} demo={backend.demo} tools={tools} />}
      </AuthGate>
    </LangContext.Provider>
  )
}

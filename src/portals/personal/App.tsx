import { DirectContact, useChannels } from './screens/Availability'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Bookmark, House, ListChecks, MessageCircle, UserRound, WifiOff } from 'lucide-react'
import { useStore } from './data/store'
import type { Key } from './i18n'
import { copyText } from './lib/device'
import { go, goToSignIn, match, useRoute } from './lib/router'
import { Account, ACCOUNT_PAGES, AccountSub, DeleteAccount, type AccountPage } from './screens/Account'
import { Calendar } from './screens/Calendar'
import { Chat } from './screens/Chat'
import { Chats } from './screens/Chats'
import { Compare } from './screens/Compare'
import { Home } from './screens/Home'
import { Notifications } from './screens/Notifications'
import { RequestDetail } from './screens/RequestDetail'
import { Saved } from './screens/Saved'
import { Requests } from './screens/Requests'
import { SignIn } from './screens/SignIn'
import { LinkPhone, Welcome } from './screens/Welcome'
import { Empty, Friend, Page } from './ui/common'
import { usePrefs } from './ui/prefs'
import { UnsavedDraft } from './ui/UnsavedDraft'

const NAV: [string, Key, typeof House][] = [
  ['/', 'navHome', House],
  ['/chats', 'navChats', MessageCircle],
  ['/requests', 'navRequests', ListChecks],
  ['/saved', 'navSaved', Bookmark],
  ['/account', 'navAccount', UserRound],
]

/** تنبيه الجهاز للجديد فقط أثناء غياب المستخدم، ولمرة واحدة لكل مفتاح. */
function useDeviceAlerts() {
  const { data } = useStore()
  const { t } = usePrefs()
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!data) return
    const fresh = data.notifications.filter(
      (n) => !n.read && seen.current && !seen.current.has(n.dedupeKey),
    )
    seen.current = new Set([...(seen.current ?? []), ...data.notifications.map((n) => n.dedupeKey)])
    if (
      data.preferences.notifyChannel !== 'app' ||
      document.visibilityState === 'visible' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    )
      return
    for (const n of fresh) {
      try {
        const alert = new Notification(t(`nt_${n.type}`), { body: n.title, tag: n.dedupeKey })
        alert.onclick = () => {
          window.focus()
          go('/requests/' + n.requestId)
        }
      } catch {
        /* بعض متصفحات الجوال تسمح بالإشعار من service worker فقط. */
      }
    }
  }, [data, t])
}

function firstVisit() {
  try {
    return !localStorage.getItem('tw.welcomed')
  } catch {
    return false
  }
}

function screen(path: string) {
  const clean = path.split('?')[0]
  let params
  if (clean === '/') return <Home />
  // مفتاح لكل محادثة: لا يبقى تسجيل ولا ورقة مفتوحة عند الانتقال إلى أخرى.
  if (clean === '/chat') return <Chat key="" />
  if ((params = match('/chat/:id', clean))) return <Chat key={params.id} thread={params.id} />
  if (clean === '/chats') return <Chats />
  if (clean === '/saved') return <Saved />
  if (clean === '/requests') return <Requests />
  if ((params = match('/requests/:id', clean))) return <RequestDetail key={params.id} id={params.id} />
  if ((params = match('/requests/:id/compare', clean))) return <Compare key={params.id} id={params.id} />
  if (clean === '/calendar') return <Calendar />
  if (clean === '/account') return <Account />
  if ((params = match('/account/:page', clean)) && ACCOUNT_PAGES.includes(params.page as AccountPage))
    return <AccountSub page={params.page as AccountPage} />
  if (clean === '/notifications') return <Notifications />
  if (clean === '/link') return <LinkPhone />
  if (clean === '/signin') return <SignIn />
  if (clean === '/delete-account') return <DeleteAccount />
  return null
}

/** رسائل كُتبت قبل الدخول: لا تُرسل لهذا الحساب إلا بموافقته. */
function Unclaimed() {
  const { t, toast } = usePrefs()
  const { unclaimed, unsaved, claim, dropUnclaimed } = useStore()
  if (!unclaimed.length) return null
  // غير المحفوظ يظهر كله مع زر النسخ، فلا مكان آخر يُقرأ منه.
  const shown = unclaimed.filter((item, i) => i < 3 || unsaved.has(item.id))
  return (
    <div className="unclaimed" role="alert">
      <p>{t('unclaimedText', { n: unclaimed.length })}</p>
      <ul>
        {shown.map((item) => (
          <li key={item.id} dir="auto">
            {item.text.slice(0, 80) || t('attach')}
            {unsaved.has(item.id) && item.text && (
              <>
                {' '}
                <button
                  className="link"
                  onClick={() =>
                    void copyText(item.text).then((ok) => toast(ok ? 'copied' : 'errGeneric'))
                  }
                >
                  {t('copy')}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <button className="button small" onClick={() => void claim()}>
        {t('unclaimedSend')}
      </button>{' '}
      <button className="button small quiet" onClick={() => void dropUnclaimed()}>
        {t('unclaimedDrop')}
      </button>
    </div>
  )
}

/** يعدّ ما يراه صاحب الجلسة فقط؛ رسائل غيره لا تُذكر له. */
function UnsavedWarning() {
  const { t } = usePrefs()
  const { messages, unclaimed, unsaved } = useStore()
  const seen = new Set([...messages, ...unclaimed].map((m) => m.id))
  const n = [...unsaved].filter((id) => seen.has(id)).length
  if (!n) return null
  return (
    <p className="offline unsaved-warning" role="alert">
      {t('unsavedWarn', { n })}
    </p>
  )
}

/** دون محتوى ولا عدد: يطمئن صاحبها أنها لم تضع. */
function Held() {
  const { t } = usePrefs()
  const { held } = useStore()
  if (!held) return null
  return (
    <p className="offline held" role="alert">
      {t('held')}
      {held === 'unsaved' && ' ' + t('heldUnsaved')}
    </p>
  )
}

export function App() {
  const { t } = usePrefs()
  const { data, gateway, online, loadError, reload } = useStore()
  const route = useRoute()
  const channels = useChannels(online && gateway.mode === 'server' && !data?.account?.verified)
  const direct = channels?.email === false && !channels.whatsapp
  useDeviceAlerts()

  useEffect(() => {
    // رابط مباشر لطلب يفتحه مباشرة؛ الترحيب للدخول من الصفحة الرئيسية فقط.
    if (route === '/' && firstVisit()) go('/welcome', true)
  }, [route])
  // قبل تأثيرات الشاشة، حتى لا يلغي تمرير المحادثة إلى آخرها.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [route])

  if (route === '/welcome')
    return (
      <main className="app bare">
        <Welcome direct={direct} whatsapp={gateway.mode === 'demo' || channels?.whatsapp === true} />
      </main>
    )

  const showContact = direct && ['/signin', '/link'].includes(route.split('?')[0])
  const content = showContact ? (
    <Page title={t('appName')} back="/">
      <DirectContact />
    </Page>
  ) : (
    screen(route)
  )
  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        {t('navHome')}
      </a>
      <nav className="nav" aria-label={t('appName')}>
        <Friend size={56} className="nav-mark" />
        {NAV.map(([path, key, Icon]) => {
          // '/chats' يضيء أيضًا داخل المحادثة العامة ومحادثة أي طلب.
          const active =
            path === '/'
              ? route === '/'
              : route.startsWith(path) || (path === '/chats' && /^\/chat($|\/|\?)/.test(route))
          return (
            <a key={path} href={'#' + path} aria-current={active ? 'page' : undefined}>
              <Icon size={22} />
              <span>{t(key)}</span>
            </a>
          )
        })}
      </nav>
      <main id="main" tabIndex={-1}>
        {__SIMULATOR__ && gateway.mode === 'demo' && <p className="demo-banner">{t('demoBanner')}</p>}
        {!online && (
          <p className="offline" role="status">
            <WifiOff size={16} /> {t('offline')}
          </p>
        )}
        {loadError === 'auth' && direct && !showContact && <DirectContact />}
        {loadError === 'auth' && !direct && route !== '/link' && route !== '/signin' && (
          <div className="offline" role="alert">
            {t('needSignIn')}{' '}
            <button className="link" onClick={() => goToSignIn('/signin', route)}>
              {t('emailSignIn')}
            </button>{' '}
            {(gateway.mode === 'demo' || channels?.whatsapp) && (
              <button className="link" onClick={() => goToSignIn('/link', route)}>
                {t('linkTitle')}
              </button>
            )}
          </div>
        )}
        <Held />
        <UnsavedWarning />
        <UnsavedDraft />
        <Unclaimed />
        {loadError === 'network' && !data && (
          <div className="offline" role="alert">
            {t('errNetwork')}{' '}
            <button className="link" onClick={() => void reload()}>
              {t('retry')}
            </button>
          </div>
        )}
        {content ?? (
          <Page title={t('appName')} back="/">
            <Empty>{t('notFound')}</Empty>
          </Page>
        )}
      </main>
    </div>
  )
}

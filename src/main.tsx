import { useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { ChevronDown, UserRound, ArrowLeft, Undo2, Store, Activity } from 'lucide-react'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-arabic'
import './style.css'
import { categories, type Snapshot } from '../shared/model'
import { active, api, closed, List, services, type Write } from './common'
import { Personal } from './Personal'
import { Composer } from './Composer'
import { Detail } from './Detail'

function App() {
  const [actor, setActor] = useState(() => sessionStorage.getItem('role') || 'customer')
  return (
    <Workspace
      actor={actor}
      key={actor}
      switchTo={(id) => {
        sessionStorage.setItem('role', id)
        setActor(id)
      }}
    />
  )
}

function Workspace({ actor, switchTo }: { actor: string; switchTo: (id: string) => void }) {
  const [page, setPage] = useState(location.hash.slice(1) || 'home')
  const [state, setState] = useState<Snapshot>()
  const [offline, setOffline] = useState('')
  const errorBox = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: 'center' })
  }, [error])
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const sequence = useRef(0)
  const load = useCallback(async () => {
    const n = ++sequence.current
    try {
      const s = await api<Snapshot>('state?actor=' + encodeURIComponent(actor))
      if (n === sequence.current) {
        setState(s)
        setOffline('')
      }
    } catch (e) {
      if (n === sequence.current) setOffline((e as Error).message)
    }
  }, [actor])
  useEffect(() => {
    function navigate() {
      setPage(location.hash.slice(1) || 'home')
      setError('')
      window.scrollTo(0, 0)
    }
    const refresh = () => {
      if (!document.hidden && !saving.current) void load()
    }
    void load()
    const timer = setInterval(refresh, 5000)
    window.addEventListener('focus', refresh)
    window.addEventListener('hashchange', navigate)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('hashchange', navigate)
    }
  }, [load])
  const customer = actor === 'customer',
    ops = actor === 'ops'
  const providers = state?.providers || []
  const jobs = (state?.jobs || []).filter((j) => !j.declined.includes(actor))
  const selected = jobs.find((j) => page === 'job/' + j.id)
  const offers = jobs.filter((j) => j.status === 'offers' && j.offers.some(active))
  const name = customer
    ? 'حساب العميل'
    : ops
      ? 'فريق التشغيل'
      : providers.find((p) => p.id === actor)?.name || 'مقدّم الخدمة'
  const write: Write = async (value) => {
    if (saving.current) return
    const create = 'draft' in value
    const path = create ? 'jobs' : 'jobs/' + selected!.id + '/actions'
    const payload = { ...value, actor }
    // Keep retries of the same command stable even after a lost response.
    const signature = JSON.stringify([path, payload])
    const prior = JSON.parse(sessionStorage.getItem('pending') || 'null')
    const key = prior?.signature === signature ? prior.key : crypto.randomUUID()
    sessionStorage.setItem('pending', JSON.stringify({ signature, key }))
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const { id } = await api<{ id: string }>(path, { ...payload, key })
      sessionStorage.removeItem('pending')
      if (create) sessionStorage.removeItem('draft')
      await load()
      location.hash =
        'action' in value && ['decline', 'withdraw'].includes(value.action) ? 'jobs' : 'job/' + id
    } catch (e) {
      setError((e as Error).message)
      await load()
    } finally {
      setBusy(false)
      saving.current = false
    }
  }
  const nav = customer
    ? [
        ['home', 'الرئيسية'],
        ['jobs', 'طلباتي'],
        ['offers', 'العروض'],
      ]
    : [['jobs', ops ? 'متابعة الطلبات' : 'طلبات الخدمة']]
  const current = customer && !page.startsWith('job/') ? page : 'jobs'
  return (
    <>
      <header>
        <div className="wrap bar row">
          <a className="brand row" href="#home">
            <img src="/mark.svg" width="42" alt="" />
            تولّاها
          </a>
          <nav className="row">
            {nav.map(([id, title]) => (
              <a key={id} aria-current={current === id ? 'page' : undefined} href={'#' + id}>
                {title}
                {id === 'offers' && offers.length > 0 && <b>{offers.length}</b>}
              </a>
            ))}
          </nav>
          <small className="local">تجربة محلية</small>
          <label className="role row">
            {customer ? <UserRound /> : ops ? <Activity /> : <Store />}
            {name}
            <ChevronDown size={16} />
            <select
              aria-label="تبديل الحساب التجريبي"
              disabled={busy}
              value={actor}
              onChange={(e) => switchTo(e.target.value)}
            >
              <option value="customer">حساب العميل</option>
              {categories.map((c) => (
                <optgroup key={c} label={services[c].title}>
                  {providers
                    .filter((p) => p.category === c)
                    .map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              ))}
              <option value="ops">فريق التشغيل</option>
            </select>
          </label>
        </div>
      </header>
      <main className="wrap">
        {!customer && (
          <div className="notice row">
            <span className="grow">
              {name} · {ops ? 'للمتابعة فقط' : 'حساب مزوّد تجريبي'}
            </span>
            <button disabled={busy} className="link" onClick={() => switchTo('customer')}>
              <Undo2 size={16} />
              الرجوع للعميل
            </button>
          </div>
        )}
        {offline && (
          <div role="alert" className="alert row">
            {offline}
            <button onClick={load}>تحديث</button>
          </div>
        )}
        {error && (
          <div ref={errorBox} className="alert row" role="alert">
            {error}
            <button onClick={() => setError('')}>إغلاق</button>
          </div>
        )}
        {!state ? (
          !offline && <p>جارٍ فتح مساحة العمل…</p>
        ) : selected ? (
          <Detail key={selected.id} job={selected} {...{ providers, actor, busy, write, switchTo }} />
        ) : page === 'home' && customer ? (
          <>
            <Composer {...{ busy, write, providers }} />
            <div className="section row">
              <h2>طلباتي الأخيرة</h2>
              <a href="#jobs" className="link">
                عرض الكل <ArrowLeft size={17} />
              </a>
            </div>
            <List jobs={jobs.slice(0, 3)} empty="ما عندك طلبات حتى الآن. اكتب أول طلب فوق." />
          </>
        ) : (
          <>
            {page.startsWith('job/') && <p className="notice">الطلب غير متاح لهذا الحساب.</p>}
            <div className="section row">
              <h1>{nav.find(([id]) => id === current)?.[1] || 'الطلبات'}</h1>
              {customer && (
                <a className="primary" href="#home">
                  طلب جديد
                </a>
              )}
            </div>
            {ops && (
              <div className="stats">
                {[
                  ['نشطة', jobs.filter((j) => !closed(j))],
                  ['مكتملة', jobs.filter((j) => j.status === 'completed')],
                  ['اعتراضات', jobs.filter((j) => j.status === 'disputed')],
                  ['تعذّر توفيرها', jobs.filter((j) => j.status === 'unavailable')],
                ].map(([label, rows]) => (
                  <div className="panel" key={String(label)}>
                    {String(label)}
                    <h2>{rows.length}</h2>
                  </div>
                ))}
              </div>
            )}
            {current === 'offers' ? (
              <List jobs={offers} empty="ما عندك عروض بانتظار القرار" />
            ) : (
              <List jobs={jobs} empty="لا توجد طلبات لهذا الحساب" />
            )}
          </>
        )}
        <footer>تولّاها · بيئة تجريبية محلية بأسماء افتراضية، دون اتصال أو حجز أو دفع حقيقي</footer>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  location.pathname === '/lab' ? <App /> : <Personal />,
)

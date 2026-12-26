import { useState, useEffect, useRef } from 'react'
import { ArrowUpLeft, ShieldCheck, MessageCirclePlus } from 'lucide-react'
import { api } from './common'
import './personal.css'
type Feed = { lastId?: string; revision: number; messages: { from: 'me' | 'assistant'; text: string }[] }
function channel() {
  const key = 'demoSender'
  const sender = localStorage.getItem(key) || crypto.randomUUID()
  localStorage.setItem(key, sender)
  return 'demo/' + sender
}
export function Personal() {
  const [path] = useState(channel)
  const [feed, setFeed] = useState<Feed>()
  const [text, setText] = useState(() => sessionStorage.getItem('personalDraft') || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const bottom = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  async function refresh() {
    try {
      const result = await api<Feed>(path)
      const pending = JSON.parse(sessionStorage.getItem('messageRetry') || 'null')
      if (pending && result.lastId === pending.id) {
        if (sessionStorage.getItem('personalDraft')?.trim() === pending.text) edit('')
        sessionStorage.removeItem('messageRetry')
        setError('')
      }
      setFeed((old) => (old && old.revision > result.revision ? old : result))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void refresh()
    const resume = () => {
      if (!lock.current) void refresh()
    }
    window.addEventListener('focus', resume)
    return () => window.removeEventListener('focus', resume)
  }, [path])
  const started = !!feed?.messages.length
  useEffect(() => {
    if (started) bottom.current?.scrollIntoView({ block: 'end' })
  }, [feed?.revision, started])
  function edit(value: string) {
    setText(value)
    sessionStorage.setItem('personalDraft', value)
  }
  async function send(raw: string) {
    const message = raw.trim()
    if (!message || lock.current || !feed) return
    lock.current = true
    setBusy(true)
    setError('')
    const last = JSON.parse(sessionStorage.getItem('messageRetry') || 'null')
    const cmd =
      last?.text === message && last.revision === feed.revision
        ? last
        : { id: crypto.randomUUID(), text: message, revision: feed.revision }
    sessionStorage.setItem('messageRetry', JSON.stringify(cmd))
    try {
      const result = await api<Feed>(path, cmd)
      setFeed(result)
      edit('')
      sessionStorage.removeItem('messageRetry')
    } catch (e) {
      setError((e as Error).message)
      await refresh()
    } finally {
      lock.current = false
      setBusy(false)
      if (matchMedia('(pointer:fine)').matches) requestAnimationFrame(() => input.current?.focus())
    }
  }

  return (
    <div className="personal">
      <header>
        <div className="bar row wrap">
          <div className="brand row">
            <img src="/mark.svg" alt="" width="42" />
            تولّاها
          </div>
          <span className="trial">محاكاة محلية</span>
          {started && (
            <button
              disabled={busy}
              className="link"
              onClick={() => {
                if (window.confirm('فتح محادثة جديدة يمسح سياق التجربة الحالية. تتابع؟'))
                  void send('طلب جديد')
              }}
            >
              <MessageCirclePlus size={19} />
              طلب جديد
            </button>
          )}
        </div>
      </header>
      <main className={'wrap ' + (started ? 'ongoing' : 'welcome')}>
        {!started && (
          <section className="hero">
            <h1>وش تبي نتولّاه عنك؟</h1>
            <p>اكتب احتياجك بطريقتك، والرد يجيك هنا.</p>
          </section>
        )}
        {started && (
          <div role="log" aria-label="محادثتك مع تولّاها" className="messages stack">
            {feed?.messages.map((m, i) => (
              <div key={i} className={'line ' + m.from}>
                {m.from === 'assistant' && <img alt="تولّاها" width="31" height="31" src="/mark.svg" />}
                <p>{m.from==='me'?m.text:m.text.split('\n').map((line,k)=><span key={k} className="chat-line">{/^https:\/\/(sa\.aqar\.fm|syarah\.com|www\.google\.com)\//.test(line)?<a target="_blank" rel="noreferrer" href={line}>{line.includes('google.com')?'فتح البحث حسب طلبك':'عرض الإعلان في '+(line.includes('aqar.fm')?'عقار':'سيارة')} ↗</a>:line}</span>)}</p>
              </div>
            ))}
            <div ref={bottom} />
          </div>
        )}
        <div className="dock">
          <form
            className="box"
            onSubmit={(e) => {
              e.preventDefault()
              void send(text)
            }}
          >
            <textarea
              ref={input}
              aria-label="رسالتك"
              maxLength={2000}
              rows={2}
              value={text}
              readOnly={busy}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void send(text)
                }
              }}
              placeholder={
                started ? 'اكتب ردك…' : 'مثلاً، دور لي شقة غرفتين بالجبيل بحدود ٢٥ ألف سنوي…'
              }
            />
            <div className="row">
              <small className="grow row">
                <ShieldCheck size={17} />
                رقمك ما ينشارك مع المزوّدين
              </small>
              <button className="primary" type="submit" disabled={!feed || busy || !text.trim()}>
                {busy ? 'لحظة…' : 'إرسال'}
                <ArrowUpLeft size={19} />
              </button>
            </div>
          </form>
          {error && (
            <div role="alert" className="alert row">
              {error}
              <button
                onClick={() => {
                  setError('')
                  void refresh()
                }}
              >
                تحديث
              </button>
            </div>
          )}
          <small className="disclaimer">
            تجربة محلية. بعض الإعلانات محفوظة، وعروض الفنيين محاكاة. واتساب غير متصل.
          </small>
        </div>
      </main>
    </div>
  )
}

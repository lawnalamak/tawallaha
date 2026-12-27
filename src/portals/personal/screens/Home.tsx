import { Bell } from 'lucide-react'
import type { DemoGateway } from '../data/demo'
import { useStore } from '../data/store'
import { go } from '../lib/router'
import { ApprovalCard, RequestRow } from '../ui/cards'
import { Friend } from '../ui/common'
import { setDraft } from '../data/draft'
import { Composer } from '../ui/Composer'
import { usePrefs } from '../ui/prefs'

export function Home() {
  const { t } = usePrefs()
  const { data, gateway, apply, messages } = useStore()
  const requests = data?.requests ?? []
  const approvals = data?.approvals.filter((a) => a.state === 'pending') ?? []
  const waiting = new Set(approvals.map((a) => a.requestId))
  // «دورك»: ما ينتظر قرارك. «علينا»: كل ما هو جارٍ.
  const yours = requests.filter(
    (r) => !waiting.has(r.id) && (r.status === 'offers' || r.status === 'problem'),
  )
  const ours = requests.filter(
    (r) => !waiting.has(r.id) && !['offers', 'problem', 'completed', 'cancelled'].includes(r.status),
  )
  const unread = data?.notifications.filter((n) => !n.read).length ?? 0
  const last = requests.find((r) => !['completed', 'cancelled'].includes(r.status))

  return (
    <section className="page home">
      <header className="topbar">
        <span className="brand">
          <Friend size={44} /> {t('appName')}
        </span>
        <button
          className="icon bell"
          onClick={() => go('/notifications')}
          aria-label={t('notifications') + (unread ? ` (${unread})` : '')}
        >
          <Bell size={22} />
          {unread > 0 && <b>{unread}</b>}
        </button>
      </header>

      <div className="ask">
        <h1>{t('homeAsk')}</h1>
        <svg className="swoosh" viewBox="0 0 240 34" aria-hidden="true">
          <path d="M6 6C22 34 190 36 214 14" />
          <circle cx="226" cy="7" r="5.5" />
          <circle cx="208" cy="3" r="3.5" />
        </svg>
      </div>

      {(approvals.length > 0 || yours.length > 0) && (
        <section className="turn" aria-labelledby="your-turn">
          <h2 id="your-turn">
            <i /> <i /> {t('yourTurn')}
          </h2>
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} showTitle />
          ))}
          {yours.map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </section>
      )}
      {ours.length > 0 && (
        <section className="ours" aria-labelledby="on-us">
          <h2 id="on-us">{t('onUs')}</h2>
          {ours.slice(0, 3).map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </section>
      )}
      {!requests.length && !messages.length && data && (
        <div className="home-empty">
          <p>{t('homeEmpty')}</p>
          {__SIMULATOR__ && gateway.mode === 'demo' && (
            <button
              className="link"
              onClick={() => void (gateway as DemoGateway).seedExamples().then(apply)}
            >
              {t('loadExamples')}
            </button>
          )}
        </div>
      )}
      <div className="home-links">
        {last && (
          <button
            className="link"
            onClick={() => {
              setDraft((d) => ({ ...d, requestId: last.id }))
              go('/chat')
            }}
          >
            {t('lastActive')}
          </button>
        )}
        {messages.length > 0 && (
          <button className="link" onClick={() => go('/chat')}>
            {t('openChat')}
          </button>
        )}
      </div>

      <div className="dock">
        <Composer onSent={() => go('/chat')} />
      </div>
    </section>
  )
}

import { useState } from 'react'
import { Bell } from 'lucide-react'
import type { NotificationType } from '../../../../shared/contracts/personal'
import { setThreadDraft } from '../data/draft'
import type { DemoGateway } from '../data/demo'
import { useStore } from '../data/store'
import { go } from '../lib/router'
import { ApprovalCard, RequestRow } from '../ui/cards'
import { Friend } from '../ui/common'
import { Composer } from '../ui/Composer'
import { usePrefs } from '../ui/prefs'
import { filterRequests } from './Requests'

/** ما يستحق الظهور هنا؛ تغير الحالة والاكتمال في صفحة الإشعارات. */
const IMPORTANT: NotificationType[] = [
  'approval_needed',
  'new_offer',
  'problem',
  'provider_reply',
  'offer_expiring',
  'appointment_soon',
]
const EXAMPLES = ['ex1', 'ex2', 'ex3', 'ex4', 'ex5', 'ex6'] as const

/** ثلاثة أمثلة تتغير مع كل فتح. الضغط يملأ الصندوق الفارغ فقط، والإرسال بيد المستخدم. */
function Examples() {
  const { t } = usePrefs()
  const [start] = useState(() => Math.floor(Math.random() * EXAMPLES.length))
  return (
    <div className="examples">
      {[0, 1, 2].map((i) => {
        const key = EXAMPLES[(start + i) % EXAMPLES.length]
        return (
          <button
            key={key}
            dir="auto"
            onClick={() => {
              setThreadDraft(undefined, (d) => (d.text.trim() ? d : { ...d, text: t(key) }))
              document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()
            }}
          >
            {t(key)}
          </button>
        )
      })}
    </div>
  )
}

export function Home() {
  const { t } = usePrefs()
  const { data, gateway, apply } = useStore()
  const requests = data?.requests ?? []
  const name = data?.account?.name
  const approvals = data?.approvals.filter((a) => a.state === 'pending') ?? []
  const waiting = new Set(approvals.map((a) => a.requestId))
  const decide = new Set(data && filterRequests(data, 'decision').map((r) => r.id))
  const open = requests.filter(
    (r) => !waiting.has(r.id) && !['completed', 'cancelled'].includes(r.status),
  )
  // «دورك»: ما ينتظر قرارك. «علينا»: كل ما هو جارٍ.
  const yours = open.filter((r) => decide.has(r.id))
  const ours = open.filter((r) => !yours.includes(r))
  const unread = data?.notifications.filter((n) => !n.read) ?? []
  // لا يتكرر تنبيه عن طلب معروض فوقه في «دورك».
  const listed = new Set([...waiting, ...yours.map((r) => r.id)])
  const alerts = unread
    .filter((n) => IMPORTANT.includes(n.type) && !listed.has(n.requestId))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 2)

  return (
    <section className="page home">
      <header className="topbar">
        <span className="brand">
          <Friend size={44} /> {t('appName')}
        </span>
        <button
          className="icon bell"
          onClick={() => go('/notifications')}
          aria-label={t('notifications') + (unread.length ? ` (${unread.length})` : '')}
        >
          <Bell size={22} />
          {unread.length > 0 && <b>{unread.length}</b>}
        </button>
      </header>

      <div className="ask">
        <p className="hello" dir="auto">
          {name ? t('hello', { name }) : t('helloGuest')}
        </p>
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
      {alerts.length > 0 && (
        <ul className="alerts" aria-label={t('notifications')}>
          {alerts.map((n) => (
            <li key={n.id}>
              <a href={'#/requests/' + encodeURIComponent(n.requestId)}>
                <b>{t(`nt_${n.type}`)}</b>
                <span dir="auto">{n.title}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {ours.length > 0 && (
        <section className="ours" aria-labelledby="on-us">
          <h2 id="on-us">{t('onUs')}</h2>
          {ours.slice(0, 3).map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </section>
      )}
      {!requests.length && data && (
        <div className="home-empty">
          <p>{t('homeEmpty')}</p>
          <Examples />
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

      <div className="dock">
        <Composer onSent={(id) => go(id ? '/chat/' + encodeURIComponent(id) : '/chat')} />
      </div>
    </section>
  )
}

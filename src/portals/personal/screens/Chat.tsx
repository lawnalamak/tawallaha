import { useEffect, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useStore } from '../data/store'
import { normalizeText } from '../lib/format'
import { Simulate } from '../ui/cards'
import { Empty, Page } from '../ui/common'
import { Composer } from '../ui/Composer'
import { MessageView } from '../ui/MessageView'
import { usePrefs } from '../ui/prefs'

export function Chat() {
  const { t, fmt } = usePrefs()
  const { messages, data, awaiting } = useStore()
  const [query, setQuery] = useState<string | null>(null)
  const words = query ? normalizeText(query) : ''
  const shown = words
    ? messages.filter((m) =>
        normalizeText(m.text + ' ' + m.attachments.map((a) => a.name).join(' ')).includes(words),
      )
    : messages
  // آخر طلب تحدثنا فيه، وآخر حدث مؤكد له.
  const requestId = [...messages].reverse().find((m) => m.requestId)?.requestId
  const request = data?.requests.find((r) => r.id === requestId)
  const last = request?.events.at(-1)

  useEffect(() => {
    if (!words) window.scrollTo(0, document.documentElement.scrollHeight)
  }, [messages.length, words, last?.id, awaiting])

  return (
    <Page
      title={t('chatTitle')}
      back="/"
      actions={
        <button
          className="icon"
          aria-label={t('searchChat')}
          aria-expanded={query !== null}
          onClick={() => setQuery(query === null ? '' : null)}
        >
          {query === null ? <Search size={20} /> : <X size={20} />}
        </button>
      }
    >
      {query !== null && (
        <input
          className="search"
          autoFocus
          type="search"
          value={query}
          placeholder={t('searchChat')}
          aria-label={t('searchChat')}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {shown.length ? (
        <ol className="messages" aria-live="polite">
          {shown.map((m) => (
            <MessageView key={m.id} message={m} />
          ))}
        </ol>
      ) : (
        <Empty>{t(words ? 'noMatches' : 'chatEmpty')}</Empty>
      )}
      {!words && awaiting && (
        <p className="waiting" role="status">
          {t('awaitingReply')}
        </p>
      )}
      {!words && request && last && (
        <div className="progress">
          <a href={'#/requests/' + request.id}>
            <span className={'dot status-' + request.status} />
            <span dir="ltr">{request.ref}</span>
            <b>{t(`ev_${last.type}`)}</b>
            <time>{fmt.short(last.at)}</time>
          </a>
          <Simulate requestId={request.id} />
        </div>
      )}
      <div className="dock">
        <Composer />
      </div>
    </Page>
  )
}

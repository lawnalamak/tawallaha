import { useEffect, useState } from 'react'
import { Search, X } from 'lucide-react'
import { unanswered, useStore } from '../data/store'
import { go } from '../lib/router'
import { normalizeText } from '../lib/format'
import { Simulate } from '../ui/cards'
import { Empty, Page } from '../ui/common'
import { Composer } from '../ui/Composer'
import { MessageView } from '../ui/MessageView'
import { usePrefs } from '../ui/prefs'

/**
 * العامة (`thread` غائب) تعرض كل ما قيل، ومحادثة الطلب تعرض رسائله وحدها.
 * الارتباط من `requestId` في الرسالة فقط، ولا يُستنتج من ترتيب الرسائل.
 */
export function Chat({ thread }: { thread?: string }) {
  const { t } = usePrefs()
  const { messages, data, awaiting } = useStore()
  const [query, setQuery] = useState<string | null>(null)
  const words = query ? normalizeText(query) : ''
  const request = thread ? data?.requests.find((r) => r.id === thread) : undefined
  const own = thread ? messages.filter((m) => m.requestId === thread) : messages
  const shown = words
    ? own.filter((m) =>
        normalizeText(m.text + ' ' + m.attachments.map((a) => a.name).join(' ')).includes(words),
      )
    : own
  const waiting = awaiting && own.some((m) => unanswered(m, messages))

  useEffect(() => {
    if (!words) window.scrollTo(0, document.documentElement.scrollHeight)
  }, [own.length, words, waiting])

  if (thread && data && !request)
    return (
      <Page title={t('chatTitle')} back="/chats">
        <Empty>{t('notFound')}</Empty>
      </Page>
    )

  return (
    <Page
      title={thread ? (request?.title ?? t('chatTitle')) : t('chatTitle')}
      back={thread ? '/chats' : '/'}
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
      {request && (
        <div className="thread-bar">
          <button className="link" onClick={() => go('/requests/' + encodeURIComponent(request.id))}>
            <span className={'dot status-' + request.status} />
            <span dir="ltr">{request.ref}</span>
            <b>{t('requestDetails')}</b>
          </button>
          <Simulate requestId={request.id} />
        </div>
      )}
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
            <MessageView key={m.id} message={m} thread={thread} />
          ))}
        </ol>
      ) : (
        <Empty>{t(words ? 'noMatches' : 'chatEmpty')}</Empty>
      )}
      {!words && waiting && (
        <p className="waiting" role="status">
          {t('awaitingReply')}
        </p>
      )}
      {/* لا صندوق كتابة لطلب لم يتأكد أنه لصاحب الجلسة. */}
      {(!thread || request) && (
        <div className="dock">
          <Composer thread={thread} />
        </div>
      )}
    </Page>
  )
}

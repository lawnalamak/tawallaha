import { useState } from 'react'
import type { Message } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { normalizeText } from '../lib/format'
import { Empty, Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'

const said = (m: Message) => m.text || m.attachments.map((a) => a.name).join('، ')

/** المحادثة العامة، ثم محادثة لكل طلب مرتبة بأحدث ما فيها. */
export function Chats() {
  const { t, fmt } = usePrefs()
  const { data, messages } = useStore()
  const [query, setQuery] = useState('')
  const words = normalizeText(query)

  const row = (path: string, title: string, list: Message[], searched: Message[], at?: string) => ({
    path,
    title,
    last: list.at(-1),
    at: list.at(-1)?.at ?? at,
    found: !words || normalizeText([title, ...searched.map(said)].join(' ')).includes(words),
  })
  const general = row(
    '/chat',
    t('generalChat'),
    messages,
    // البحث يدل على محادثة الطلب نفسها، والعامة لما لا طلب له.
    messages.filter((m) => !m.requestId),
  )
  const threads = (data?.requests ?? [])
    .map((r) => {
      const own = messages.filter((m) => m.requestId === r.id)
      return row('/chat/' + encodeURIComponent(r.id), r.title, own, own, r.updatedAt)
    })
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  const shown = [general, ...threads].filter((c) => c.found)

  return (
    <Page title={t('navChats')}>
      <input
        className="search"
        type="search"
        value={query}
        placeholder={t('searchChats')}
        aria-label={t('searchChats')}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.length ? (
        <div className="list">
          {shown.map((c) => (
            <a key={c.path} className="conversation" href={'#' + c.path}>
              <strong dir="auto">{c.title}</strong>
              {c.at && <time dateTime={c.at}>{fmt.short(c.at)}</time>}
              {c.last && <span dir="auto">{said(c.last).slice(0, 90)}</span>}
            </a>
          ))}
        </div>
      ) : (
        <Empty>{t('noMatches')}</Empty>
      )}
    </Page>
  )
}

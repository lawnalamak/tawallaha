import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import type { Request, Snapshot } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { normalizeText } from '../lib/format'
import { RequestRow } from '../ui/cards'
import { live } from '../ui/offers'
import { Empty, Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'

export const FILTERS = [
  'all',
  'decision',
  'searching',
  'offers',
  'executing',
  'completed',
  'cancelled',
] as const
export type Filter = (typeof FILTERS)[number]

/** بعد هذه الحالات لا قرار ينتظرك في العروض. */
const SETTLED = ['completed', 'cancelled', 'confirmed', 'in_progress', 'paused']

export function filterRequests(data: Snapshot, filter: Filter): Request[] {
  const approval = new Set(data.approvals.filter((a) => a.state === 'pending').map((a) => a.requestId))
  const offered = new Set(data.offers.filter(live).map((o) => o.requestId))
  const offers = (r: Request) =>
    !SETTLED.includes(r.status) && (r.status === 'offers' || offered.has(r.id))
  const decision = (r: Request) => approval.has(r.id) || r.status === 'problem' || offers(r)
  const match: Record<Filter, (r: Request) => boolean> = {
    all: () => true,
    decision,
    searching: (r) => ['received', 'searching', 'contacting'].includes(r.status) && !decision(r),
    offers,
    executing: (r) => r.status === 'confirmed' || r.status === 'in_progress',
    completed: (r) => r.status === 'completed',
    cancelled: (r) => r.status === 'cancelled',
  }
  return data.requests.filter(match[filter])
}

export function Requests() {
  const { t } = usePrefs()
  const { data } = useStore()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  if (!data) return <Page title={t('navRequests')}>{null}</Page>
  const words = normalizeText(query)
  const shown = filterRequests(data, filter).filter(
    (r) => !words || normalizeText(r.title + ' ' + r.ref).includes(words),
  )

  return (
    <Page
      title={t('navRequests')}
      actions={
        <a className="icon" href="#/calendar" aria-label={t('navCalendar')} title={t('navCalendar')}>
          <CalendarDays size={21} />
        </a>
      }
    >
      {data.requests.length > 0 && (
        <>
          <input
            className="search"
            type="search"
            value={query}
            placeholder={t('searchRequests')}
            aria-label={t('searchRequests')}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="filters" role="group">
            {FILTERS.map((f) => {
              const count = f === 'all' ? 0 : filterRequests(data, f).length
              return (
                <button
                  key={f}
                  className={filter === f ? 'on' : ''}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {t(`f_${f}`)}
                  {count > 0 && <b>{count}</b>}
                </button>
              )
            })}
          </div>
        </>
      )}
      {shown.length ? (
        <div className="list">
          {shown.map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </div>
      ) : (
        <Empty>{t(data.requests.length ? 'emptyFilter' : 'emptyRequests')}</Empty>
      )}
    </Page>
  )
}

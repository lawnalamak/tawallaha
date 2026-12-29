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
  'active',
  'approval',
  'offers',
  'upcoming',
  'completed',
  'cancelled',
  'saved',
] as const
export type Filter = (typeof FILTERS)[number]

export function filterRequests(data: Snapshot, filter: Filter, now = Date.now()): Request[] {
  const has = {
    approval: new Set(data.approvals.filter((a) => a.state === 'pending').map((a) => a.requestId)),
    offers: new Set(data.offers.filter(live).map((o) => o.requestId)),
    upcoming: new Set(
      data.appointments
        .filter((a) => !['cancelled', 'done'].includes(a.state) && Date.parse(a.start) > now)
        .map((a) => a.requestId),
    ),
  }
  return data.requests.filter((r) => {
    if (filter === 'all') return true
    if (filter === 'active') return !['completed', 'cancelled'].includes(r.status)
    if (filter === 'completed' || filter === 'cancelled') return r.status === filter
    if (filter === 'saved') return r.saved
    return has[filter].has(r.id)
  })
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

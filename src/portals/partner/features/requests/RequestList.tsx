import { useLayoutEffect, useState } from 'react'
import {
  BUCKETS,
  SORTS,
  type Bucket,
  type PartnerRequest,
  type Sort,
} from '../../../../../shared/contracts/partner'
import { useApp, useData, useWorkspace } from '../../app/context'
import { listPlace, leaveList } from '../../app/listPlace'
import { href, replace, useRoute } from '../../app/router'
import { isLate } from '../../domain/buckets'
import { activeOffer, offerTotal } from '../../domain/machine'
import { fill, type Dictionary } from '../../i18n'
import { IntakePanel } from '../Intake'
import { Button, Empty, Loaded, PageHead, Badge } from '../../ui/core'
import { StateBadge } from '../../ui/status'

const PAGE = 30
const sortLabel: Record<Sort, keyof Dictionary['requests']> = {
  deadline: 'sortDeadline',
  newest: 'sortNewest',
  updated: 'sortUpdated',
  appointment: 'sortAppointment',
}

export function RequestList() {
  const { t } = useApp()
  const { ws, employeeId } = useWorkspace()
  const account = `${ws.business.id}:${employeeId}`
  const { query } = useRoute()
  const bucket = BUCKETS.find((b) => b === query.get('tab')) ?? 'all'
  const sort = SORTS.find((s) => s === query.get('sort')) ?? 'deadline'
  const search = query.get('q') ?? ''
  const city = query.get('city') ?? ''
  const branchId = query.get('branch') ?? ''
  // A longer list belongs to the filters it was lengthened under.
  const shown = JSON.stringify([bucket, sort, search, city, branchId])
  const [longer, setLonger] = useState(() => {
    const left = listPlace(account)
    return { shown, limit: left?.hash === location.hash ? left.limit : PAGE }
  })
  // Once the filters change the longer list is over, even if the same filters come back.
  if (longer.shown !== shown) setLonger({ shown, limit: PAGE })
  const limit = longer.shown === shown ? longer.limit : PAGE

  const { data, error, retry } = useData(
    (g) =>
      g
        .list({ bucket, sort, search, city, branchId, limit: Math.min(limit, 100), offset: 0 })
        .then(async (first) => {
          // The API caps a page at 100; longer lists are read page by page.
          const items = [...first.items]
          while (items.length < Math.min(limit, first.total)) {
            const next = await g.list({
              bucket,
              sort,
              search,
              city,
              branchId,
              limit: 100,
              offset: items.length,
            })
            if (!next.items.length) break
            items.push(...next.items)
          }
          return { ...first, items: items.slice(0, limit) }
        }),
    [bucket, sort, search, city, branchId, limit],
  )
  const filters = (patch: Record<string, string>) => ({
    tab: bucket,
    sort,
    q: search,
    city,
    branch: branchId,
    ...patch,
  })
  const set = (patch: Record<string, string>) => replace('requests', filters(patch))

  const loaded = data !== undefined
  useLayoutEffect(() => {
    const left = listPlace(account)
    if (!loaded || !left?.returning || left.hash !== location.hash) return
    left.returning = false
    scrollTo(0, left.y)
  }, [loaded, account])
  const leave = () => leaveList(account, location.hash, limit, scrollY)

  // Counts and filters would all read zero, which is not what is wrong.
  if (data?.intake && error === undefined)
    return (
      <div className="page">
        <PageHead title={t.requests.title} />
        <IntakePanel state={data.intake} retry={retry} />
      </div>
    )

  return (
    <div className="page">
      <PageHead title={t.requests.title} />
      <nav className="tabs" aria-label={t.requests.tabs}>
        {BUCKETS.map((b: Bucket) => (
          <a key={b} href={href('requests', filters({ tab: b }))} aria-current={b === bucket}>
            {t.bucket[b]}
            {data && <b>{data.counts[b]}</b>}
          </a>
        ))}
      </nav>
      <div className="filters">
        <input
          type="search"
          value={search}
          maxLength={80}
          placeholder={t.requests.searchHint}
          aria-label={t.common.search}
          onChange={(e) => set({ q: e.target.value })}
        />
        <select
          value={sort}
          aria-label={t.requests.sort}
          onChange={(e) => set({ sort: e.target.value })}
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {t.requests[sortLabel[s]]}
            </option>
          ))}
        </select>
        <select value={city} aria-label={t.common.city} onChange={(e) => set({ city: e.target.value })}>
          <option value="">{t.requests.allCities}</option>
          {data?.cities.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {ws.branches.length > 0 && (
          <select
            value={branchId}
            aria-label={t.business.branches}
            onChange={(e) => set({ branch: e.target.value })}
          >
            <option value="">{t.requests.allBranches}</option>
            {ws.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <Loaded data={data} error={error} retry={retry} rows={5}>
        {(list) =>
          list.items.length === 0 ? (
            <div className="panel">
              <Empty
                action={
                  search || city || branchId ? (
                    <Button onClick={() => set({ q: '', city: '', branch: '' })}>
                      {t.requests.clearSearch}
                    </Button>
                  ) : (
                    <Button onClick={retry}>{t.requests.refresh}</Button>
                  )
                }
              >
                {search || city || branchId
                  ? t.requests.emptySearch
                  : ws.business.receiving || ws.directRequests
                    ? t.requests.empty
                    : t.requests.emailOnly}
              </Empty>
            </div>
          ) : (
            <>
              <p className="muted small" aria-live="polite">
                {fill(t.requests.count, { n: list.total })}
              </p>
              <ul className="requests">
                {list.items.map((r) => (
                  <Row key={r.id} request={r} onOpen={leave} />
                ))}
              </ul>
              {list.items.length < list.total && (
                <Button onClick={() => setLonger({ shown, limit: limit + PAGE })}>{t.common.more}</Button>
              )}
            </>
          )
        }
      </Loaded>
    </div>
  )
}

function Row({ request: r, onOpen }: { request: PartnerRequest; onOpen: () => void }) {
  const { t, f } = useApp()
  const offer = activeOffer(r)
  const waiting = ['new', 'open', 'negotiating'].includes(r.state)
  return (
    <li>
      <a className="request-row" href={href(`requests/${r.id}`)} onClick={onOpen}>
        <h3>{r.title}</h3>
        <span className="meta">
          <bdi>{r.reference}</bdi>
          {r.area.city && (
            <span>
              {r.area.city}
              {r.area.district && `، ${r.area.district}`}
            </span>
          )}
          {waiting && (
            <span className={Date.parse(r.respondBy) - Date.now() < 3_600_000 ? 'urgent-time' : ''}>
              {t.detail.deadline}: {f.relative(r.respondBy)}
            </span>
          )}
          {r.appointment && !waiting && <span>{f.dateTime(r.appointment.startsAt)}</span>}
          {offer && <span>{f.money(offerTotal(offer), offer.currency)}</span>}
        </span>
        <span className="side">
          <StateBadge state={r.state} />
          {isLate(r, Date.now()) && <Badge tone="bad">{t.bucket.late}</Badge>}
        </span>
      </a>
    </li>
  )
}

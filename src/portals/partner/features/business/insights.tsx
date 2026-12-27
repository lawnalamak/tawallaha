import { useApp, useData, useWorkspace } from '../../app/context'
import { href } from '../../app/router'
import { activeOffer } from '../../domain/machine'
import { rates, confirmedValue } from '../../domain/metrics'
import { toLocalInput } from '../../domain/time'
import { fill } from '../../i18n'
import { Badge, Empty, Loaded } from '../../ui/core'
import type { PartnerGateway, PartnerRequest, Bucket } from '../../../../../shared/contracts/partner'

async function everyRequest(g: PartnerGateway, bucket: Bucket) {
  const items: PartnerRequest[] = []
  let total = 1
  while (items.length < total) {
    const page = await g.list({
      bucket,
      sort: 'appointment',
      search: '',
      city: '',
      branchId: '',
      limit: 100,
      offset: items.length,
    })
    total = page.total
    if (!page.items.length) break
    items.push(...page.items)
  }
  return items
}

export function Calendar() {
  const { t, f } = useApp()
  const { ws } = useWorkspace()
  const { data, error, retry } = useData(
    async (g) => [...(await everyRequest(g, 'appointments')), ...(await everyRequest(g, 'in_progress'))],
    [],
  )
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(items) => {
        if (!items.length) return <Empty>{t.business.noCalendar}</Empty>
        // A record may know of an appointment without a date for it. It is listed, not left out.
        const undated = items.filter((r) => !r.appointment)
        const days = new Map<string, PartnerRequest[]>()
        for (const r of items
          .filter((r) => r.appointment)
          .sort((a, b) => Date.parse(a.appointment!.startsAt) - Date.parse(b.appointment!.startsAt))) {
          const day = toLocalInput(Date.parse(r.appointment!.startsAt)).slice(0, 10)
          days.set(day, [...(days.get(day) ?? []), r])
        }
        return (
          <div className="stack">
            {undated.length > 0 && (
              <section className="panel stack tight">
                <h2>{t.business.undated}</h2>
                <ul className="list">
                  {undated.map((r) => (
                    <li key={r.id}>
                      <a href={href(`requests/${r.id}`)}>{r.title}</a>
                      <span className="muted small"> {activeOffer(r)?.slot}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {[...days].map(([day, list]) => (
              <section key={day} className="panel stack tight">
                <h2 className="row">
                  {f.date(`${day}T12:00:00+03:00`)}
                  {ws.timeOff.some((o) => o.from <= day && day <= o.to) && (
                    <Badge tone="attention">{t.business.conflictDay}</Badge>
                  )}
                </h2>
                <ul className="list">
                  {list.map((r) => (
                    <li key={r.id}>
                      <strong>{f.time(r.appointment!.startsAt)}</strong>{' '}
                      <a href={href(`requests/${r.id}`)}>{r.title}</a>
                      <span className="muted small"> {r.area.district}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )
      }}
    </Loaded>
  )
}

export function Reports() {
  const { t, f } = useApp()
  const { ws } = useWorkspace()
  const { data, error, retry } = useData((g) => everyRequest(g, 'all'), [])
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(all) => {
        const { responseRate, winRate } = rates(all)
        const done = all.filter((r) => r.state === 'completed')
        const value = confirmedValue(all)
        const rows: [string, string][] = [
          [t.business.received, f.number(all.length)],
          [t.business.offered, f.number(all.filter((r) => r.offers.length).length)],
          [
            t.business.won,
            f.number(all.filter((r) => r.offers.some((o) => o.state === 'accepted')).length),
          ],
          [t.business.done, f.number(done.length)],
          [t.home.responseRate, responseRate === null ? t.home.notEnough : f.percent(responseRate)],
          [t.home.winRate, winRate === null ? t.home.notEnough : f.percent(winRate)],
          [
            t.home.confirmedValue,
            value.length ? value.map((v) => f.money(v.amount, v.currency)).join(' + ') : t.home.noValue,
          ],
          [
            t.business.avgRating,
            ws.business.rating.count
              ? `${f.number(ws.business.rating.average)} (${fill(t.business.ratingsCount, { n: ws.business.rating.count })})`
              : t.common.none,
          ],
        ]
        return (
          <>
            <section className="panel stack tight">
              <p className="muted small">{t.business.reportsNote}</p>
              {all.some((r) => r.events.length === 0) && (
                <p className="small">{t.business.reportsCurrentOnly}</p>
              )}
              {rows.map(([label, v]) => (
                <div className="measure" key={label}>
                  <span>{label}</span>
                  <b>{v}</b>
                </div>
              ))}
            </section>
            <section className="panel stack tight">
              <h2>{t.business.history}</h2>
              {done.length === 0 ? (
                <p className="muted">{t.business.noHistory}</p>
              ) : (
                <ul className="list">
                  {done.slice(0, 50).map((r) => (
                    <li key={r.id} className="row between">
                      <a href={href(`requests/${r.id}`)}>{r.title}</a>
                      <span className="small muted">
                        {r.rating && `★ ${r.rating.stars} `}
                        {f.date(r.updatedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )
      }}
    </Loaded>
  )
}

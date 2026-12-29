import { useState } from 'react'
import type { PartnerRequest } from '../../../../../shared/contracts/partner'
import type { WorkItem } from '../../../../../shared/contracts/partner/dispatch'
import { useApp, useData, useWorkspace } from '../../app/context'
import { href } from '../../app/router'
import { byUrgency } from '../../domain/tasks'
import { Empty, Loaded, Notice, PageHead } from '../../ui/core'
import { StateBadge } from '../../ui/status'
import { TaskRow } from './TaskRow'

const PAGE = 100

export function Tasks() {
  const { t } = useApp()
  const { team } = useWorkspace()
  return (
    <div className="page">
      <PageHead title={t.tasks.title} />
      {team ? <Distributed /> : <Active />}
    </div>
  )
}

/** The requests behind the tasks, for their titles and times. */
function useRequests() {
  const { data, error, retry } = useData(
    (g) =>
      g.list({ bucket: 'all', sort: 'updated', search: '', city: '', branchId: '', limit: PAGE, offset: 0 }),
    [],
  )
  return { data, error, retry }
}

function Distributed() {
  const { t } = useApp()
  const { team, role, employeeId } = useWorkspace()
  const { data, error, retry } = useRequests()
  const personal = role !== 'viewer'
  const shared = role !== 'technician'
  const [view, setView] = useState<'mine' | 'team'>(personal ? 'mine' : 'team')
  const items = byUrgency(team!.items.filter((i) => i.progress !== 'closed'))
  const mine = items.filter((i) => i.employeeId === employeeId)

  return (
    <Loaded data={data} error={error} retry={retry}>
      {(page) => {
        const requests = new Map(page.items.map((r) => [r.id, r]))
        const rows = (list: WorkItem[]) => (
          <ul className="tasks">
            {list
              .filter((i) => requests.has(i.requestId))
              .map((i) => (
                <TaskRow key={i.requestId} item={i} request={requests.get(i.requestId)!} />
              ))}
          </ul>
        )
        const hidden = items.some((i) => !requests.has(i.requestId))
        return (
          <>
            {personal && shared && (
              <div className="segments" role="group" aria-label={t.tasks.title}>
                {(['mine', 'team'] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                    {t.tasks[v]}
                    <span className="count">{v === 'mine' ? mine.length : items.length - mine.length}</span>
                  </button>
                ))}
              </div>
            )}
            {view === 'mine' ? (
              mine.length ? (
                rows(mine)
              ) : (
                <Empty>{t.tasks.none}</Empty>
              )
            ) : (
              <ByPerson items={items} rows={rows} />
            )}
            {hidden && <Notice>{t.tasks.partial}</Notice>}
          </>
        )
      }}
    </Loaded>
  )
}

/** Waiting tasks first, then each colleague's. One's own are under the other tab. */
function ByPerson({ items, rows }: { items: WorkItem[]; rows: (list: WorkItem[]) => React.ReactNode }) {
  const { t } = useApp()
  const { team, role, employeeId } = useWorkspace()
  const free = items.filter((i) => !i.employeeId)
  const people = team!.roster.filter((p) => p.id !== employeeId && p.role !== 'viewer')
  const others = people.map((person) => ({
    person,
    held: items.filter((i) => i.employeeId === person.id),
  }))
  // A colleague outside the roster still holds the task: keep it visible.
  const known = new Set(team!.roster.map((p) => p.id))
  const elsewhere = items.filter((i) => i.employeeId && !known.has(i.employeeId))
  const showPeople = role !== 'agent'
  if (!free.length && !elsewhere.length && !(showPeople && others.length))
    return <Empty>{t.tasks.noneTeam}</Empty>
  return (
    <div className="stack">
      {free.length > 0 && (
        <section className="stack tight">
          <h2>{t.tasks.progress.unassigned}</h2>
          {rows(free)}
        </section>
      )}
      {showPeople &&
        others.map(({ person, held }) => (
          <section className="stack tight" key={person.id}>
            <h2 className="person">
              {person.name}
              <span className="muted small">
                {t.role[person.role]}
                {!person.available && ` — ${t.tasks.offDuty}`}
              </span>
            </h2>
            {held.length ? rows(held) : <p className="muted small">{t.tasks.noneActive}</p>}
          </section>
        ))}
      {elsewhere.length > 0 && (
        <section className="stack tight">
          <h2>{t.tasks.colleague}</h2>
          {rows(elsewhere)}
        </section>
      )}
    </div>
  )
}

/** Without task distribution there is no "mine": the business's active jobs are shown. */
function Active() {
  const { t, f, gateway } = useApp()
  const { data, error, retry } = useData(async (g) => {
    const query = { sort: 'appointment' as const, search: '', city: '', branchId: '', limit: PAGE, offset: 0 }
    const [working, booked] = await Promise.all([
      g.list({ ...query, bucket: 'in_progress' }),
      g.list({ ...query, bucket: 'appointments' }),
    ])
    const seen = new Set<string>()
    return [...working.items, ...booked.items].filter((r) => !seen.has(r.id) && seen.add(r.id))
  }, [gateway])
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(jobs: PartnerRequest[]) =>
        jobs.length === 0 ? (
          <Empty>{t.tasks.noneActive}</Empty>
        ) : (
          <ul className="tasks">
            {jobs.map((r) => (
              <li key={r.id}>
                <a href={href(`requests/${r.id}`)}>
                  <strong>{r.title}</strong>
                  <span className="muted small">
                    {[r.area.district, r.appointment && f.dateTime(r.appointment.startsAt)]
                      .filter(Boolean)
                      .join(t.common.listSeparator)}
                  </span>
                </a>
                <StateBadge state={r.state} />
              </li>
            ))}
          </ul>
        )
      }
    </Loaded>
  )
}

import { useState } from 'react'
import { Pause, Play } from 'lucide-react'
import type { Bucket, Dashboard } from '../../../../shared/contracts/partner'
import type { WorkItem } from '../../../../shared/contracts/partner/dispatch'
import { useApp, useData, useWorkspace } from '../app/context'
import { fill } from '../i18n'
import { href } from '../app/router'
import { byUrgency, manages } from '../domain/tasks'
import { IntakePanel } from './Intake'
import { TaskRow } from './tasks/TaskRow'
import { WelcomeAfterCode } from './PhoneCode'
import { Badge, Button, Empty, Field, Loaded, Notice, PageHead, Sheet } from '../ui/core'

const reasonKey = {
  new: 'reasonNew',
  deadline: 'reasonDeadline',
  approval: 'reasonApproval',
  discount: 'reasonDiscount',
  late: 'reasonLate',
  dispute: 'reasonDispute',
} as const

export function Home() {
  const { t } = useApp()
  const { data, error, retry } = useData((g) => g.dashboard(), [])
  return (
    <div className="page">
      <PageHead title={t.home.title} />
      <WelcomeAfterCode />
      <Receiving off={!data || data.intake !== undefined} />
      <Setup />
      <Loaded data={data} error={error} retry={retry}>
        {(d) => (d.intake ? <IntakePanel state={d.intake} retry={retry} /> : <Overview d={d} />)}
      </Loaded>
    </div>
  )
}

/**
 * The same figures, ordered by what each role does with them. A technician starts from their own
 * next task; who is free is for those who hand work out; figures are for those who may see reports.
 */
function Overview({ d }: { d: Dashboard }) {
  const { t, f } = useApp()
  const { role, team, employeeId, can } = useWorkspace()
  const technician = role === 'technician'
  const mine = team?.items.filter((i) => i.employeeId === employeeId) ?? []
  const next = byUrgency(mine.filter((i) => i.progress !== 'closed' && i.progress !== 'reported'))[0]
  // A technician answers no customer: only what concerns a job already agreed.
  const urgent = technician
    ? d.urgent.filter(
        (item) =>
          ['approval', 'late', 'dispute'].includes(item.reason) &&
          (!team || mine.some((i) => i.requestId === item.requestId)),
      )
    : d.urgent
  const pipeline: [Bucket, string][] = [
    ['new', t.home.newOpportunities],
    ['awaiting_reply', t.home.awaitingReply],
    ['offers', t.home.offers],
    ['negotiating', t.home.negotiating],
    ['appointments', t.home.appointments],
    ['in_progress', t.home.inProgress],
    ['completed', t.home.completed],
    ['late', t.home.late],
  ]
  const rate = (value: number | null) =>
    value === null ? <span className="muted small">{t.home.notEnough}</span> : <b>{f.percent(value)}</b>
  return (
    <>
      {technician && team && <NextTask item={next} />}
      <div className="columns">
        {(!technician || urgent.length > 0) && (
          <section className="panel" aria-labelledby="needs">
            <h2 id="needs">{t.home.needsYou}</h2>
            {urgent.length === 0 ? (
              <Empty>{t.home.nothing}</Empty>
            ) : (
              <ul className="queue">
                {urgent.map((item) => (
                  <li key={item.requestId}>
                    <a href={href(`requests/${item.requestId}`)} data-reason={item.reason}>
                      <span className="mark" aria-hidden />
                      <span style={{ minWidth: 0 }}>
                        <strong>{item.title}</strong>
                        <span className="muted small">
                          {t.home[reasonKey[item.reason]]} <bdi>{item.reference}</bdi>
                        </span>
                      </span>
                      <span className="small urgent-time">{f.relative(item.at)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <div className="stack">
          {manages(role) && team && <TeamNow />}
          {can('reports.view') && (
            <section className="panel" aria-labelledby="performance">
              <h2 id="performance">{t.home.performance}</h2>
              <a className="measure" href={href('business/reports')}>
                <span>{t.home.responseRate}</span>
                {rate(d.responseRate)}
              </a>
              <a className="measure" href={href('business/reports')}>
                <span>{t.home.winRate}</span>
                {rate(d.winRate)}
              </a>
              <a className="measure" href={href('requests', { tab: 'completed' })}>
                <span>{t.home.confirmedValue}</span>
                {d.confirmedValue.length ? (
                  <b>{d.confirmedValue.map((v) => f.money(v.amount, v.currency)).join(' + ')}</b>
                ) : (
                  <span className="muted small">{t.home.noValue}</span>
                )}
              </a>
            </section>
          )}
          {!(technician && team) && (
            <section className="panel" aria-labelledby="upcoming">
              <h2 id="upcoming">{t.home.upcoming}</h2>
              {d.upcoming.length === 0 ? (
                <p className="muted">{t.home.noUpcoming}</p>
              ) : (
                <ul className="list">
                  {d.upcoming.map((r) => (
                    <li key={r.id}>
                      <a href={href(`requests/${r.id}`)}>{r.title}</a>
                      <div className="muted small">{f.dateTime(r.appointment!.startsAt)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>
      {!technician && (
        <section aria-labelledby="pipeline" className="stack tight">
          <h2 id="pipeline">{t.home.pipeline}</h2>
          <div className="ledger">
            {pipeline.map(([bucket, label]) => (
              <a
                key={bucket}
                href={href('requests', { tab: bucket })}
                data-hot={(bucket === 'new' || bucket === 'late') && d.counts[bucket] > 0}
              >
                <b>{f.number(d.counts[bucket])}</b>
                {label}
              </a>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function NextTask({ item }: { item: WorkItem | undefined }) {
  const { t } = useApp()
  return (
    <section className="panel stack tight" aria-labelledby="next-task">
      <h2 id="next-task">{t.tasks.next}</h2>
      {item ? <NextRow key={item.requestId} item={item} /> : <p className="muted">{t.tasks.none}</p>}
    </section>
  )
}

function NextRow({ item }: { item: WorkItem }) {
  const { data, error, retry } = useData((g) => g.get(item.requestId), [item.requestId])
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(request) => (
        <ul className="tasks">
          <TaskRow item={item} request={request} />
        </ul>
      )}
    </Loaded>
  )
}

/** Who can take work now and how much waits for someone. */
function TeamNow() {
  const { t, f } = useApp()
  const { team, server } = useWorkspace()
  const workers = team!.roster.filter((p) => p.role !== 'viewer')
  const free = team!.items.filter((i) => !i.employeeId && i.progress !== 'closed').length
  return (
    <section className="panel" aria-labelledby="team-now">
      <h2 id="team-now">{t.tasks.teamNow}</h2>
      {server.capabilities.includes('availability') && (
        <a className="measure" href={href('tasks')}>
          <span>{t.tasks.available}</span>
          <b>
            {fill(t.tasks.outOf, {
              n: f.number(workers.filter((p) => p.available).length),
              m: f.number(workers.length),
            })}
          </b>
        </a>
      )}
      <a className="measure" href={href('tasks')}>
        <span>{t.tasks.progress.unassigned}</span>
        <b>{f.number(free)}</b>
      </a>
    </section>
  )
}

/** `off`: nothing can arrive for this account now, so nothing here says that it will. */
function Receiving({ off }: { off: boolean }) {
  const { t } = useApp()
  const { ws, act, can, busy } = useWorkspace()
  const [pausing, setPausing] = useState(false)
  const [reason, setReason] = useState('')
  const { business } = ws
  // The portal accepts its own invitations by email too. Switchboard intake is managed separately.
  if (!business.contacts.whatsapp && (off || ws.directRequests))
    return ws.directRequests && !off ? <Notice>{t.requests.direct}</Notice> : null
  if (!business.consentAt)
    return (
      <section className="panel next stack tight">
        <h2>{t.home.consentTitle}</h2>
        <p>{t.home.consentBody}</p>
        <div>
          <Button
            variant="primary"
            busy={busy}
            disabled={!can('business.write')}
            onClick={() => act({ type: 'accept_opportunities' })}
          >
            {t.home.consentAccept}
          </Button>
        </div>
      </section>
    )
  return (
    <div className="row between">
      <div className="row">
        <Badge tone={business.receiving ? 'good' : 'attention'}>
          {business.receiving ? t.home.receivingOn : t.home.receivingOff}
        </Badge>
        {!business.receiving && business.pausedReason && (
          <span className="muted small">{business.pausedReason}</span>
        )}
      </div>
      {can('business.write') &&
        (business.receiving ? (
          <Button compact onClick={() => setPausing(true)}>
            <Pause size={15} aria-hidden />
            {t.home.pause}
          </Button>
        ) : (
          <Button
            compact
            variant="primary"
            busy={busy}
            onClick={() => act({ type: 'set_receiving', receiving: true, reason: '' })}
          >
            <Play size={15} aria-hidden />
            {t.home.resume}
          </Button>
        ))}
      {pausing && (
        <Sheet title={t.home.pause} onClose={() => setPausing(false)}>
          <div className="form">
            <Field label={t.home.pauseReason} optional>
              <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Button
              variant="primary"
              busy={busy}
              onClick={async () => {
                if (await act({ type: 'set_receiving', receiving: false, reason: reason.trim() }))
                  setPausing(false)
              }}
            >
              {t.home.pause}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

/** Shown only while something is still missing from a new profile. */
function Setup() {
  const { t } = useApp()
  const { ws, can } = useWorkspace()
  if (!can('business.write')) return null
  const todo = [
    !ws.services.length && ['business/services', t.home.setupServices],
    !ws.business.description && ['business/profile', t.home.setupProfile],
    !ws.business.coverage.length && ['business/coverage', t.home.setupCoverage],
  ].filter(Boolean) as [string, string][]
  if (!todo.length) return null
  return (
    <section className="panel stack tight">
      <h2>{t.home.setupTitle}</h2>
      <div className="row">
        {todo.map(([to, label]) => (
          <a key={to} className="btn compact" href={href(to)}>
            {label}
          </a>
        ))}
      </div>
    </section>
  )
}

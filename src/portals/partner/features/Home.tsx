import { useState } from 'react'
import { Pause, Play } from 'lucide-react'
import type { Bucket, Dashboard } from '../../../../shared/contracts/partner'
import { useApp, useData, useWorkspace } from '../app/context'
import { href } from '../app/router'
import { IntakePanel } from './Intake'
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

function Overview({ d }: { d: Dashboard }) {
  const { t, f } = useApp()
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
      <div className="columns">
        <section className="panel" aria-labelledby="needs">
          <h2 id="needs">{t.home.needsYou}</h2>
          {d.urgent.length === 0 ? (
            <Empty>{t.home.nothing}</Empty>
          ) : (
            <ul className="queue">
              {d.urgent.map((item) => (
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
        <div className="stack">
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
        </div>
      </div>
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
    </>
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

import { useState, type FormEvent } from 'react'
import {
  ESCALATIONS,
  toLatinDigits,
  type AssistantSettings,
  type Suggestion,
} from '../../../../../shared/contracts/partner'
import { useApp, useData, useWorkspace } from '../../app/context'
import { href, navigate } from '../../app/router'
import { Badge, Button, Field, Notice, PageHead } from '../../ui/core'

export function Assistant() {
  const { t } = useApp()
  const { performs } = useWorkspace()
  return (
    <div className="page">
      <PageHead title={t.assistant.title}>
        <a className="btn compact" href={href('business/services')}>
          {t.assistant.services}
        </a>
      </PageHead>
      <p>{t.assistant.intro}</p>
      <Notice tone="attention">{t.assistant.notConnected}</Notice>
      <div className="columns">
        <div className="stack">
          <Suggestions />
          <Log />
        </div>
        <fieldset
          disabled={!performs('save_assistant')}
          className={performs('save_assistant') ? undefined : 'readonly'}
        >
          <Rules />
        </fieldset>
      </div>
    </div>
  )
}

function Suggestions() {
  const { t } = useApp()
  const { ws, act, busy, performs } = useWorkspace()
  const { data } = useData(
    (g) =>
      g.list({
        bucket: 'awaiting_reply',
        sort: 'deadline',
        search: '',
        city: '',
        branchId: '',
        limit: 5,
        offset: 0,
      }),
    [],
  )
  const pending = ws.suggestions.filter((s) => s.state === 'pending')
  const open =
    data?.items.filter(
      (r) =>
        ['new', 'open', 'negotiating'].includes(r.state) && !pending.some((s) => s.requestId === r.id),
    ) ?? []
  return (
    <section className="panel stack">
      <h2>{t.assistant.suggestions}</h2>
      {pending.length === 0 && (
        <p className="muted">
          {ws.assistant.enabled ? t.assistant.noSuggestions : t.assistant.enableFirst}
        </p>
      )}
      {pending.map((s) => (
        <Card key={s.id} suggestion={s} />
      ))}
      {ws.assistant.enabled && performs('request_suggestion') && open.length > 0 && (
        <ul className="list">
          {open.map((r) => (
            <li key={r.id} className="row between">
              <a href={href(`requests/${r.id}`)}>{r.title}</a>
              <Button
                compact
                busy={busy}
                onClick={() => void act({ type: 'request_suggestion', requestId: r.id }, '')}
              >
                {t.assistant.suggestFor}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Card({ suggestion: s }: { suggestion: Suggestion }) {
  const { t } = useApp()
  const { act, busy, performs } = useWorkspace()
  const [reply, setReply] = useState(s.reply)
  // Approving a reply stays here; turning it into an offer is a separate, explicit choice.
  const decide = async (approve: boolean, toOffer = false) => {
    const done = await act(
      { type: 'decide_suggestion', id: s.id, approve, editedReply: reply.trim() },
      approve ? t.assistant.approved : t.common.saved,
    )
    if (done && toOffer) navigate(`requests/${s.requestId}/offer`, { price: String(s.price) })
  }
  return (
    <article
      className="stack tight"
      style={{ borderTop: '1px solid var(--line)', paddingTop: '0.8rem' }}
    >
      <a href={href(`requests/${s.requestId}`)}>{t.detail.number}</a>
      {s.escalations.length > 0 && (
        <div className="row">
          <Badge tone="attention">{t.assistant.needsYou}</Badge>
          {s.escalations.map((e) => (
            <Badge key={e} tone="quiet">
              {t.assistant[`esc_${e}`]}
            </Badge>
          ))}
        </div>
      )}
      <textarea
        value={reply}
        maxLength={600}
        aria-label={t.assistant.suggestions}
        dir="auto"
        onChange={(e) => setReply(e.target.value)}
      />
      {performs('decide_suggestion') && (
        <div className="row">
          <Button variant="primary" compact busy={busy} onClick={() => void decide(true)}>
            {t.assistant.approve}
          </Button>
          {s.price !== null && s.price > 0 && (
            <Button compact busy={busy} onClick={() => void decide(true, true)}>
              {t.assistant.use}
            </Button>
          )}
          <Button compact busy={busy} onClick={() => void decide(false)}>
            {t.assistant.reject}
          </Button>
        </div>
      )}
    </article>
  )
}

function Log() {
  const { t, f } = useApp()
  const { ws } = useWorkspace()
  return (
    <section className="panel stack tight">
      <h2>{t.assistant.log}</h2>
      {ws.decisions.length === 0 ? (
        <p className="muted">{t.assistant.noLog}</p>
      ) : (
        <ol className="timeline">
          {ws.decisions.slice(0, 30).map((d) => (
            <li key={d.id}>
              <strong>{t.assistant[`d_${d.action}`]}</strong>
              <div className="muted small">
                {d.actor} · {f.dateTime(d.at)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function Rules() {
  const { t } = useApp()
  const { ws, act, busy } = useWorkspace()
  const [v, setV] = useState<AssistantSettings>(ws.assistant)
  const [numbers, setNumbers] = useState({
    maxDiscountPercent: String(v.maxDiscountPercent),
    minOrderValue: String(v.minOrderValue),
    dailyCapacity: String(v.dailyCapacity),
  })
  const [error, setError] = useState('')
  function submit(e: FormEvent) {
    e.preventDefault()
    const num = (s: string) => Number(toLatinDigits(s) || NaN)
    const settings = {
      ...v,
      maxDiscountPercent: num(numbers.maxDiscountPercent),
      minOrderValue: num(numbers.minOrderValue),
      dailyCapacity: num(numbers.dailyCapacity),
    }
    const bad =
      !(settings.maxDiscountPercent >= 0 && settings.maxDiscountPercent <= 90) ||
      !(settings.minOrderValue >= 0) ||
      !Number.isInteger(settings.dailyCapacity) ||
      settings.dailyCapacity > 500
    setError(bad ? t.error.invalid : '')
    if (!bad) void act({ type: 'save_assistant', settings })
  }
  const number = (key: keyof typeof numbers, label: string) => (
    <Field label={label}>
      <input
        className="ltr"
        inputMode="numeric"
        value={numbers[key]}
        maxLength={8}
        onChange={(e) => setNumbers({ ...numbers, [key]: e.target.value })}
      />
    </Field>
  )
  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <h2>{t.assistant.settings}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={v.enabled}
          onChange={(e) => setV({ ...v, enabled: e.target.checked })}
        />
        <span>{t.assistant.enabled}</span>
      </label>
      <p className="muted small">{t.assistant.approvalAlways}</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="grid2">
        {number('maxDiscountPercent', t.assistant.maxDiscount)}
        {number('minOrderValue', t.assistant.minOrder)}
        {number('dailyCapacity', t.assistant.capacity)}
      </div>
      <Field label={t.assistant.terms}>
        <textarea
          value={v.negotiationTerms}
          maxLength={600}
          onChange={(e) => setV({ ...v, negotiationTerms: e.target.value })}
        />
      </Field>
      <Field label={t.assistant.availability}>
        <input
          value={v.availabilityNote}
          maxLength={300}
          onChange={(e) => setV({ ...v, availabilityNote: e.target.value })}
        />
      </Field>
      <fieldset className="field">
        <legend>{t.assistant.escalations}</legend>
        {ESCALATIONS.map((key) => (
          <label className="check" key={key}>
            <input
              type="checkbox"
              checked={v.escalations.includes(key)}
              onChange={(e) =>
                setV({
                  ...v,
                  escalations: e.target.checked
                    ? [...v.escalations, key]
                    : v.escalations.filter((x) => x !== key),
                })
              }
            />
            <span>{t.assistant[`esc_${key}`]}</span>
          </label>
        ))}
      </fieldset>
      <div>
        <Button type="submit" variant="primary" busy={busy}>
          {t.common.save}
        </Button>
      </div>
    </form>
  )
}

import { useState, type FormEvent } from 'react'
import { NOTIFICATION_KINDS } from '../../../../../shared/contracts/partner'
import { PRIVACY_URL, SUPPORT_EMAIL } from '../../app/config'
import { useApp, useWorkspace } from '../../app/context'
import { Badge, Button, Field, Notice, Sheet } from '../../ui/core'
import { LanguageButton } from '../Brand'
import { CodeStep, EmailForm, useStored, type Pending } from '../EmailCode'

/** Links a sign-in email to the person's own membership, only after they prove it. */
function SignInEmail() {
  const { t, gateway, toast } = useApp()
  const { ws, employeeId } = useWorkspace()
  const [pending, setPending] = useStored<Pending>(`link.${employeeId}`)
  const [adding, setAdding] = useState(false)
  const close = () => {
    setPending(null)
    setAdding(false)
  }
  return (
    <section className="panel stack tight">
      <h2>{t.auth.linkTitle}</h2>
      <p>{ws.loginEmail ? <span className="ltr">{ws.loginEmail}</span> : t.auth.linkNone}</p>
      <p className="muted small">
        {t.auth.approval}: {t.business[`v_${ws.business.verification.state}`]}
      </p>
      {pending ? (
        <CodeStep
          pending={pending}
          onPending={setPending}
          send={(email) => gateway.linkEmailStart(email)}
          resend={(id) => gateway.emailResend(id)}
          verify={async (id, code) => {
            await gateway.linkEmailVerify(id, code)
            close()
            toast(t.auth.linkDone)
          }}
          onChangeEmail={() => {
            setPending(null)
            setAdding(true)
          }}
        />
      ) : adding ? (
        <>
          <EmailForm send={(email) => gateway.linkEmailStart(email)} onSent={setPending} />
          <Button variant="ghost" onClick={close}>
            {t.common.cancel}
          </Button>
        </>
      ) : (
        <div>
          <Button onClick={() => setAdding(true)}>
            {ws.loginEmail ? t.auth.linkChange : t.auth.linkButton}
          </Button>
        </div>
      )}
    </section>
  )
}

export function Settings() {
  const { t } = useApp()
  const { ws, act, busy, performs } = useWorkspace()
  const [confirming, setConfirming] = useState(false)
  const prefs = ws.notificationPrefs
  const save = (patch: Partial<typeof prefs>) =>
    void act({ type: 'save_notification_prefs', prefs: { ...prefs, ...patch } })
  return (
    <>
      <SignInEmail />
      <section className="panel stack tight">
        {/* Switches the server cannot save, or this role may not, are left out, not greyed. */}
        {performs('save_notification_prefs') && (
          <>
            <h2>{t.business.notifPrefs}</h2>
            <fieldset className="stack tight">
              <label className="check">
                <input
                  type="checkbox"
                  checked={prefs.whatsapp}
                  onChange={(e) => save({ whatsapp: e.target.checked })}
                />
                <span>{t.business.byWhatsapp}</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prefs.email}
                  onChange={(e) => save({ email: e.target.checked })}
                />
                <span>{t.business.byEmail}</span>
              </label>
              <h3>{t.business.muted}</h3>
              {NOTIFICATION_KINDS.filter((k) => k !== 'system').map((kind) => (
                <label className="check" key={kind}>
                  <input
                    type="checkbox"
                    checked={prefs.muted.includes(kind)}
                    onChange={(e) =>
                      save({
                        muted: e.target.checked
                          ? [...prefs.muted, kind]
                          : prefs.muted.filter((k) => k !== kind),
                      })
                    }
                  />
                  <span>{t.business[`n_${kind}`]}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <div>
          <LanguageButton />
        </div>
      </section>
      <section className="panel stack tight">
        <h2>{t.business.plan}</h2>
        <p>{t.business.planFree}</p>
      </section>
      <section className="panel stack tight">
        <h2>{t.business.privacyTitle}</h2>
        <p>{t.business.privacyBody}</p>
        <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
          {t.auth.privacy}
        </a>
        {ws.dataDeletionRequestedAt ? (
          <Notice tone="attention">{t.business.deleteRequested}</Notice>
        ) : (
          <div>
            {performs('request_data_deletion') ? (
              <Button variant="danger" onClick={() => setConfirming(true)}>
                {t.business.deleteData}
              </Button>
            ) : (
              // The server takes no such request yet, so it goes to support.
              <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(t.business.deleteData)}`}>
                {t.business.deleteData}
              </a>
            )}
          </div>
        )}
      </section>
      {confirming && (
        <Sheet title={t.business.deleteData} onClose={() => setConfirming(false)}>
          <div className="stack">
            <p>{t.business.deleteConfirm}</p>
            <Button
              variant="danger"
              busy={busy}
              onClick={async () =>
                (await act({ type: 'request_data_deletion' })) && setConfirming(false)
              }
            >
              {t.common.confirm}
            </Button>
          </div>
        </Sheet>
      )}
    </>
  )
}

export function Support() {
  const { t, f } = useApp()
  const { ws, act, busy, performs } = useWorkspace()
  const [v, setV] = useState({ subject: '', body: '' })
  const [errors, setErrors] = useState<{ subject?: string; body?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const found = {
      subject: v.subject.trim().length < 3 ? t.error.required : undefined,
      body: v.body.trim().length < 5 ? t.error.required : undefined,
    }
    setErrors(found)
    if (found.subject || found.body) return
    if (await act({ type: 'open_ticket', ...v, requestId: null })) setV({ subject: '', body: '' })
  }
  // Where the server takes no tickets, or this role may not open one, support is by email.
  const tickets = performs('open_ticket')
  return (
    <>
      {!tickets && (
        <div>
          <a className="btn primary" href={`mailto:${SUPPORT_EMAIL}`}>
            {t.auth.recoveryMail}
          </a>
        </div>
      )}
      {tickets && (
        <form className="panel form" onSubmit={submit} noValidate>
          <Field label={t.business.subject} error={errors.subject}>
            <input
              value={v.subject}
              maxLength={100}
              onChange={(e) => setV({ ...v, subject: e.target.value })}
            />
          </Field>
          <Field label={t.business.body} error={errors.body}>
            <textarea
              value={v.body}
              maxLength={1000}
              onChange={(e) => setV({ ...v, body: e.target.value })}
            />
          </Field>
          <div className="row between">
            <Button type="submit" variant="primary" busy={busy}>
              {t.business.openTicket}
            </Button>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{t.auth.recoveryMail}</a>
          </div>
        </form>
      )}
      {(tickets || ws.tickets.length > 0) && (
        <section className="panel stack tight">
          <h2>{t.business.tickets}</h2>
          {ws.tickets.length === 0 ? (
            <p className="muted">{t.business.noTickets}</p>
          ) : (
            <ul className="list">
              {ws.tickets.map((tk) => (
                <li key={tk.id}>
                  <strong>{tk.subject}</strong> <Badge tone="quiet">{t.business[`t_${tk.state}`]}</Badge>
                  <p className="small">{tk.body}</p>
                  <span className="muted small">{f.dateTime(tk.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  )
}

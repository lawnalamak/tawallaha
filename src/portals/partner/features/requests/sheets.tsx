import { useState, type FormEvent, type ReactNode } from 'react'
import type { Attachment, RequestCommand } from '../../../../../shared/contracts/partner'
import { useApp } from '../../app/context'
import { fromLocalInput, toLocalInput } from '../../domain/time'
import { Button, Field, Sheet } from '../../ui/core'
import { FilePicker } from '../../ui/files'

export type SheetKind =
  | 'withdraw_offer'
  | 'decline'
  | 'ask_clarification'
  | 'decline_discount'
  | 'decline_appointment'
  | 'propose_reschedule'
  | 'add_note'
  | 'add_proof'
  | 'report_done'
  | 'reply_complaint'

type Props = {
  kind: SheetKind
  busy: boolean
  /** The offer on the request, shown before it is withdrawn. */
  standing: string
  /** Why it cannot be sent just now; while this is shown the button does nothing. */
  held?: ReactNode
  onClose: () => void
  onSubmit: (command: RequestCommand) => void
}

export function CommandSheet({ kind, standing, held, busy, onClose, onSubmit }: Props) {
  const { t, toast } = useApp()
  const [text, setText] = useState('')
  const [when, setWhen] = useState(() => toLocalInput(Date.now() + 24 * 3_600_000))
  const [files, setFiles] = useState<Attachment[]>([])
  const [error, setError] = useState('')

  const label = {
    withdraw_offer: t.common.reason,
    decline: t.common.reason,
    ask_clarification: t.action.question,
    decline_discount: t.common.note,
    decline_appointment: t.common.reason,
    propose_reschedule: t.common.reason,
    add_note: t.action.noteText,
    add_proof: '',
    report_done: t.action.summary,
    reply_complaint: t.action.complaintReply,
  }[kind]
  const minimum =
    { ask_clarification: 5, propose_reschedule: 3, add_note: 1, reply_complaint: 3 }[
      kind as 'add_note'
    ] ?? 0
  const warning =
    kind === 'withdraw_offer'
      ? t.action.withdrawConfirm
      : kind === 'decline'
        ? t.action.declineConfirm
        : ''

  function submit(e: FormEvent) {
    e.preventDefault()
    if (held) return
    const value = text.trim()
    if (value.length < minimum) return setError(t.error.required)
    if (kind === 'add_proof') {
      if (!files.length) return toast(t.error.required, true)
      return onSubmit({ type: kind, files })
    }
    switch (kind) {
      case 'ask_clarification':
        return onSubmit({ type: kind, question: value })
      case 'decline_discount':
      case 'reply_complaint':
        return onSubmit({ type: kind, message: value })
      case 'add_note':
        return onSubmit({ type: kind, text: value })
      case 'report_done':
        return onSubmit({ type: kind, summary: value })
      case 'propose_reschedule':
        return onSubmit({ type: kind, startsAt: fromLocalInput(when), reason: value })
      default:
        return onSubmit({ type: kind, reason: value })
    }
  }

  return (
    <Sheet title={t.action[kind]} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        {held}
        {kind === 'withdraw_offer' && !held && (
          <p>
            <strong>{standing}</strong>
          </p>
        )}
        {warning && <p>{warning}</p>}
        {kind === 'propose_reschedule' && (
          <Field label={t.action.newTime}>
            <input
              type="datetime-local"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              required
            />
          </Field>
        )}
        {kind === 'add_proof' ? (
          <FilePicker
            files={files}
            onChange={setFiles}
            max={4}
            label={t.offer.attach}
            hint={t.offer.attachHint}
          />
        ) : (
          <Field label={label} optional={!minimum} error={error}>
            <textarea value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <Button
          type="submit"
          variant={
            kind === 'decline' || kind === 'withdraw_offer' || kind === 'decline_appointment'
              ? 'danger'
              : 'primary'
          }
          busy={busy}
          disabled={Boolean(held)}
        >
          {t.action[kind]}
        </Button>
      </form>
    </Sheet>
  )
}

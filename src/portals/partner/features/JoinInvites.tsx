/**
 * Invitations waiting for a number that was just proven. The person sees who invited them and as
 * what before anything is joined. A server without invitations has none to show.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { PartnerError } from '../../../../shared/contracts/partner'
import { errorText, useApp } from '../app/context'
import type { TeamInvite } from '../data/dispatch'
import { Button, ErrorState, Skeleton } from '../ui/core'

export function JoinInvites({
  onNone,
  onJoined,
  onLeave,
}: {
  /** Nothing is waiting for this number. */
  onNone: () => void
  onJoined: () => void
  onLeave: () => void
}) {
  const { t, f, dispatch } = useApp()
  const [invites, setInvites] = useState<TeamInvite[]>()
  const [failure, setFailure] = useState<unknown>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [declining, setDeclining] = useState('')
  const [busy, setBusy] = useState(false)
  /** One key for each answer, so sending it again cannot answer twice. */
  const keys = useRef(new Map<string, string>())
  const none = useRef(onNone)
  none.current = onNone

  const load = useCallback(async () => {
    setFailure(null)
    try {
      const open = (await dispatch.invites())?.filter((i) => Date.parse(i.expiresAt) > Date.now())
      if (open?.length) setInvites(open)
      else none.current()
    } catch (e) {
      // The proof of the number is gone, so there is nothing this page may list.
      if (e instanceof PartnerError && e.code === 'unauthorized') none.current()
      else setFailure(e)
    }
  }, [dispatch])
  useEffect(() => void load(), [load])

  async function answer(inviteId: string, accept: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    setNote('')
    const what = `${inviteId}:${accept}`
    const key = keys.current.get(what) ?? crypto.randomUUID()
    keys.current.set(what, key)
    const drop = () => setInvites((list) => list?.filter((i) => i.inviteId !== inviteId))
    try {
      await dispatch.answerInvite(inviteId, accept, key)
    } catch (e) {
      setBusy(false)
      if (e instanceof PartnerError && (e.code === 'not_found' || e.code === 'expired')) {
        drop()
        return setNote(t.join.gone)
      }
      return setError(errorText(t, e))
    }
    // Stays busy when joining: this screen is left either way.
    if (accept) return onJoined()
    drop()
    setDeclining('')
    setBusy(false)
    setNote(t.join.declined)
  }

  if (failure)
    return (
      <div className="panel">
        <ErrorState error={failure} retry={() => void load()} />
      </div>
    )
  if (!invites)
    return (
      <div className="panel">
        <Skeleton rows={2} />
      </div>
    )
  return (
    <section className="panel stack" aria-labelledby="join-title">
      <div>
        <h2 id="join-title">{t.join.title}</h2>
        <p className="muted small">{t.join.body}</p>
      </div>
      {invites.map((i) => (
        <div key={i.inviteId} className="stack tight">
          <p>
            <strong>{i.businessName}</strong>
            <br />
            <span className="muted">
              {t.join.role}: {t.role[i.role]}
              <br />
              {t.join.expires}: <bdi>{f.dateTime(i.expiresAt)}</bdi>
            </span>
          </p>
          <div className="row">
            {declining === i.inviteId ? (
              <>
                <Button variant="primary" busy={busy} onClick={() => answer(i.inviteId, false)}>
                  {t.join.confirmDecline}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setDeclining('')}>
                  {t.join.keep}
                </Button>
              </>
            ) : (
              <>
                <Button variant="primary" busy={busy} onClick={() => answer(i.inviteId, true)}>
                  {t.join.accept}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setDeclining(i.inviteId)}>
                  {t.join.decline}
                </Button>
              </>
            )}
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="err">
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      <Button variant="ghost" disabled={busy} onClick={onLeave}>
        {t.join.back}
      </Button>
    </section>
  )
}

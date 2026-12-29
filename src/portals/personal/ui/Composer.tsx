import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Camera, Check, Link2, MapPin, Mic, Paperclip, Trash2, X } from 'lucide-react'
import type { Attachment, Request } from '../../../../shared/contracts/personal'
import {
  addAttachment,
  currentDraft,
  draftScope,
  EMPTY_DRAFT,
  onWiped,
  part,
  setThreadDraft,
  subscribeDraft,
  type Draft,
} from '../data/draft'
import { idb } from '../data/idb'
import { useStore } from '../data/store'
import type { Key } from '../i18n'
import { locate } from '../lib/device'
import { isNative } from '../lib/native'
import { normalizeText, safeUrl } from '../lib/format'
import { useRecorder } from '../lib/recorder'
import { AttachmentView } from './Attachments'
import { Sheet } from './common'
import { usePrefs } from './prefs'

const MAX_BYTES = 15 * 1024 * 1024

function useDraft() {
  const [draft, set] = useState<Draft>(currentDraft)
  useEffect(() => subscribeDraft(set), [])
  return draft
}

/** `thread`: محادثة طلب بعينه، فتُرسل ضمنه ولها مسودتها. دونه العامة. */
export function Composer({
  thread,
  onSent,
}: {
  thread?: string
  onSent?: (requestId?: string) => void
}) {
  const { t, toast } = usePrefs()
  const { data, send, messages } = useStore()
  const draft = part(useDraft(), thread)
  const here = () => part(currentDraft(), thread)
  const setDraft = (update: (d: Draft) => Draft) => setThreadDraft(thread, update)
  const [linking, setLinking] = useState(false)
  const [similar, setSimilar] = useState<Request | null>(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const box = useRef<HTMLTextAreaElement>(null)

  /** صاحب التسجيل الجاري ووقت بدئه: من بدأه، لا من يظهر حين ينتهي. */
  const recording = useRef<{ owner: string | null; since: number }>({ owner: null, since: 0 })
  // تبدل الحساب من تبويب آخر: لا يبقى أمام التالي رابط كتبه غيره ولا طلبه المشابه.
  const account = data?.account?.id
  const shown = useRef(account)
  useEffect(() => {
    if (shown.current && shown.current !== account) {
      setLinking(false)
      setSimilar(null)
    }
    shown.current = account
  }, [account])

  useEffect(() => {
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = Math.min(area.scrollHeight, 160) + 'px'
  }, [draft.text])

  async function attach(
    blob: Blob,
    meta: Omit<Attachment, 'id' | 'mime' | 'size'>,
    scope = draftScope(),
    since = Date.now(),
  ) {
    if (blob.size > MAX_BYTES) return toast('tooBig')
    if (here().attachments.length >= 10) return toast('tooMany')
    const id = crypto.randomUUID()
    await idb.set('blob:' + id, blob)
    add({ ...meta, id, mime: blob.type || 'application/octet-stream', size: blob.size }, scope, since)
  }
  function add(item: Attachment, scope = draftScope(), since = Date.now()) {
    if (scope === draftScope() && here().attachments.length >= 10) return toast('tooMany')
    void addAttachment(scope, item, since, thread)
  }
  function removeAttachment(id: string) {
    void idb.del('blob:' + id)
    setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== id) }))
  }
  async function pick(files: FileList | null) {
    const scope = draftScope()
    const since = Date.now()
    for (const file of Array.from(files ?? []))
      await attach(
        file,
        {
          kind: file.type.startsWith('image/') ? 'image' : 'file',
          name: file.name.slice(0, 180),
        },
        scope,
        since,
      )
  }

  const recorder = useRecorder((blob, seconds) => {
    const { owner, since } = recording.current
    void attach(blob, { kind: 'audio', name: t('voiceNote'), durationSec: seconds }, owner, since)
  })
  function record() {
    if (recorder.busy()) return
    const owner = draftScope()
    recording.current = { owner, since: Date.now() }
    void recorder
      .start(() => draftScope() === owner)
      .catch(() => toast(isNative() ? 'micDeniedApp' : 'micDenied'))
  }
  // خرج صاحب التسجيل من تبويب آخر: يقف الميكروفون ولا يُحفظ ما سُجّل له.
  const finish = useRef(recorder.finish)
  finish.current = recorder.finish
  useEffect(
    () =>
      onWiped((id) => {
        if (recording.current.owner === id) finish.current(false)
      }),
    [],
  )

  async function addLocation() {
    const scope = draftScope()
    const since = Date.now()
    try {
      const { lat, lng } = await locate()
      add({ id: crypto.randomUUID(), kind: 'location', name: t('myLocation'), lat, lng }, scope, since)
    } catch {
      toast(isNative() ? 'locationDeniedApp' : 'locationDenied')
    }
  }

  async function submit(mode?: 'same' | 'new') {
    const current = here()
    if (sending.current || (!current.text.trim() && !current.attachments.length)) return
    // داخل محادثة الطلب الطلب معروف؛ خارجها لا يُربط إلا باختيار صريح.
    let requestId = thread ?? current.requestId
    if (!requestId && !mode && current.text.trim()) {
      const words = normalizeText(current.text)
      const open = data?.requests.find(
        (r) => !['completed', 'cancelled'].includes(r.status) && normalizeText(r.detail) === words,
      )
      if (open) return setSimilar(open)
    }
    if (mode === 'same') requestId = similar?.id
    setSimilar(null)
    sending.current = true
    setBusy(true)
    try {
      const result = await send(
        {
          type: 'message.send',
          text: current.text.trim(),
          attachments: current.attachments,
          requestId,
          replyTo: current.replyTo,
        },
        // تُفرَّغ المسودة حين تصير الرسالة في صندوق الإرسال، فلا تضيع ولا تتكرر.
        () => setDraft(() => EMPTY_DRAFT),
      )
      if (result === 'queued' && !navigator.onLine) toast('offline')
      if (result === 'rejected') toast('errRejected')
      onSent?.(requestId)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const about = thread ? undefined : data?.requests.find((r) => r.id === draft.requestId)
  const replied = messages.find((m) => m.id === draft.replyTo)
  const ready = !!(draft.text.trim() || draft.attachments.length)

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {similar && (
        <div className="similar" role="alert">
          <p>
            {t('similarTitle')}: <strong>{similar.ref}</strong>
          </p>
          <button type="button" className="button small" onClick={() => void submit('same')}>
            {t('similarContinue')}
          </button>
          <button type="button" className="button small quiet" onClick={() => void submit('new')}>
            {t('similarNew')}
          </button>
        </div>
      )}
      {(about || replied) && (
        <div className="context">
          <span dir="auto">
            {replied
              ? `${t('replyingTo')}: ${replied.text.slice(0, 70)}`
              : `${t('aboutRequest')}: ${about!.title}`}
          </span>
          <button
            type="button"
            className="icon"
            aria-label={t('close')}
            onClick={() => setDraft((d) => ({ ...d, requestId: undefined, replyTo: undefined }))}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {draft.attachments.length > 0 && (
        <div className="draft-attachments">
          {draft.attachments.map((item) => (
            <AttachmentView key={item.id} item={item} onRemove={() => removeAttachment(item.id)} />
          ))}
        </div>
      )}
      {recorder.seconds !== null ? (
        <div className="recording" role="status">
          <button
            type="button"
            className="icon"
            aria-label={t('cancelRecord')}
            onClick={() => recorder.finish(false)}
          >
            <Trash2 size={20} />
          </button>
          <span className="pulse" />
          <span>{t('recording')}</span>
          <b dir="ltr">
            {Math.floor(recorder.seconds / 60)}:{String(recorder.seconds % 60).padStart(2, '0')}
          </b>
          <button
            type="button"
            className="send"
            aria-label={t('stopRecord')}
            onClick={() => recorder.finish(true)}
          >
            <Check size={22} />
          </button>
        </div>
      ) : (
        <>
          <textarea
            ref={box}
            rows={1}
            dir="auto"
            value={draft.text}
            maxLength={4000}
            placeholder={t('placeholder')}
            aria-label={t('placeholder')}
            onChange={(e) => {
              setSimilar(null)
              setDraft((d) => ({ ...d, text: e.target.value }))
            }}
            onKeyDown={(e) => {
              // الإدخال يرسل على لوحة المفاتيح فقط؛ في الجوال سطر جديد.
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                matchMedia('(pointer: fine)').matches
              ) {
                e.preventDefault()
                void submit()
              }
            }}
          />
          <div className="tools">
            <label className="icon" title={t('attach')}>
              <Paperclip size={21} />
              <span className="sr">{t('attach')}</span>
              <input
                type="file"
                multiple
                onChange={(e) => {
                  void pick(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
            <label className="icon" title={t('camera')}>
              <Camera size={21} />
              <span className="sr">{t('camera')}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  void pick(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
            <button
              type="button"
              className="icon"
              aria-label={t('location')}
              title={t('location')}
              onClick={() => void addLocation()}
            >
              <MapPin size={21} />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={t('addLink')}
              title={t('addLink')}
              onClick={() => setLinking(true)}
            >
              <Link2 size={21} />
            </button>
            <span className="grow" />
            {ready ? (
              <>
                <button type="button" className="icon" aria-label={t('record')} onClick={record}>
                  <Mic size={21} />
                </button>
                <button className="send" disabled={busy} aria-label={t('send')}>
                  <ArrowUp size={22} />
                </button>
              </>
            ) : (
              <button type="button" className="send" aria-label={t('record')} onClick={record}>
                <Mic size={22} />
              </button>
            )}
          </div>
        </>
      )}
      {linking && (
        <LinkSheet
          onClose={() => setLinking(false)}
          onAdd={(url) => add({ id: crypto.randomUUID(), kind: 'link', name: url.slice(0, 200), url })}
        />
      )}
    </form>
  )
}

function LinkSheet({ onClose, onAdd }: { onClose(): void; onAdd(url: string): void }) {
  const { t } = usePrefs()
  const [value, setValue] = useState('')
  const [error, setError] = useState<Key | null>(null)
  return (
    <Sheet title={t('addLink')} onClose={onClose}>
      <label className="field">
        {t('linkPrompt')}
        <input
          dir="ltr"
          inputMode="url"
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {error && <p className="error">{t(error)}</p>}
      <button
        type="button"
        className="button"
        onClick={() => {
          const url = safeUrl(value)
          if (!url) return setError('linkInvalid')
          onAdd(url)
          onClose()
        }}
      >
        {t('add')}
      </button>
    </Sheet>
  )
}

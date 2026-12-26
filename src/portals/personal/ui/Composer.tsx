import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Camera, Check, Link2, MapPin, Mic, Paperclip, Trash2, X } from 'lucide-react'
import type { Attachment, Request } from '../../../../shared/contracts/personal'
import { idb } from '../data/idb'
import { useStore } from '../data/store'
import type { Key } from '../i18n'
import { locate } from '../lib/device'
import { normalizeText, safeUrl } from '../lib/format'
import { useRecorder } from '../lib/recorder'
import { AttachmentView } from './Attachments'
import { Sheet } from './common'
import { usePrefs } from './prefs'

export type Draft = { text: string; attachments: Attachment[]; requestId?: string; replyTo?: string }
const EMPTY: Draft = { text: '', attachments: [] }
const MAX_BYTES = 15 * 1024 * 1024

/** مسودة واحدة تنتقل بين الرئيسية والمحادثة وتبقى بعد إغلاق التطبيق. */
let cached: Draft | null = null
const listeners = new Set<(d: Draft) => void>()
export function setDraft(update: (draft: Draft) => Draft) {
  cached = update(cached ?? EMPTY)
  void idb.set('draft', cached)
  listeners.forEach((fn) => fn(cached!))
}
export const forgetDraft = () => {
  cached = null
  listeners.forEach((fn) => fn(EMPTY))
}
function useDraft() {
  const [draft, set] = useState<Draft>(cached ?? EMPTY)
  useEffect(() => {
    listeners.add(set)
    if (cached) set(cached)
    else
      void idb.get<Draft>('draft').then((saved) => {
        if (saved && !cached) {
          cached = saved
          listeners.forEach((fn) => fn(saved))
        }
      })
    return () => void listeners.delete(set)
  }, [])
  return draft
}

export function Composer({ onSent }: { onSent?: () => void }) {
  const { t, toast } = usePrefs()
  const { data, send, messages } = useStore()
  const draft = useDraft()
  const [linking, setLinking] = useState(false)
  const [similar, setSimilar] = useState<Request | null>(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = Math.min(area.scrollHeight, 160) + 'px'
  }, [draft.text])

  async function attach(blob: Blob, meta: Omit<Attachment, 'id' | 'mime' | 'size'>) {
    if (blob.size > MAX_BYTES) return toast('tooBig')
    if ((cached?.attachments.length ?? 0) >= 10) return toast('tooMany')
    const id = crypto.randomUUID()
    await idb.set('blob:' + id, blob)
    add({ ...meta, id, mime: blob.type || 'application/octet-stream', size: blob.size })
  }
  function add(item: Attachment) {
    if ((cached?.attachments.length ?? 0) >= 10) return toast('tooMany')
    setDraft((d) => ({ ...d, attachments: [...d.attachments, item] }))
  }
  function removeAttachment(id: string) {
    void idb.del('blob:' + id)
    setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== id) }))
  }
  async function pick(files: FileList | null) {
    for (const file of Array.from(files ?? []))
      await attach(file, {
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        name: file.name.slice(0, 180),
      })
  }

  const recorder = useRecorder((blob, seconds) => {
    void attach(blob, { kind: 'audio', name: t('voiceNote'), durationSec: seconds })
  })

  async function addLocation() {
    try {
      const { lat, lng } = await locate()
      add({ id: crypto.randomUUID(), kind: 'location', name: t('myLocation'), lat, lng })
    } catch {
      toast('locationDenied')
    }
  }

  async function submit(mode?: 'same' | 'new') {
    const current = cached ?? EMPTY
    if (sending.current || (!current.text.trim() && !current.attachments.length)) return
    let requestId = current.requestId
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
      const result = await send({
        type: 'message.send',
        text: current.text.trim(),
        attachments: current.attachments,
        requestId,
        replyTo: current.replyTo,
      })
      // الرسالة صارت في صندوق الإرسال حتى لو لم تصل، فلا تضيع ولا تتكرر.
      setDraft(() => EMPTY)
      if (result === 'queued' && !navigator.onLine) toast('offline')
      if (result === 'rejected') toast('errRejected')
      onSent?.()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const about = data?.requests.find((r) => r.id === draft.requestId)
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
                <button
                  type="button"
                  className="icon"
                  aria-label={t('record')}
                  onClick={() => void recorder.start().catch(() => toast('micDenied'))}
                >
                  <Mic size={21} />
                </button>
                <button className="send" disabled={busy} aria-label={t('send')}>
                  <ArrowUp size={22} />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="send"
                aria-label={t('record')}
                onClick={() => void recorder.start().catch(() => toast('micDenied'))}
              >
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

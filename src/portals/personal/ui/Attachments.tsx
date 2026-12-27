import { useState } from 'react'
import { FileText, Link2, MapPin, X } from 'lucide-react'
import type { Attachment } from '../../../../shared/contracts/personal'
import { safeUrl } from '../lib/format'
import { Sheet, useAttachmentUrl } from './common'
import { usePrefs } from './prefs'

const fileSize = (bytes = 0) =>
  bytes > 1_048_576
    ? (bytes / 1_048_576).toFixed(1) + ' MB'
    : Math.max(1, Math.round(bytes / 1024)) + ' KB'

export function AttachmentView({ item, onRemove }: { item: Attachment; onRemove?: () => void }) {
  const { t } = usePrefs()
  const url = useAttachmentUrl(item)
  const [preview, setPreview] = useState(false)
  // نسخة محلية، أو ملف من خادمنا على النطاق نفسه، وغيرهما http أو https فقط.
  const own = url?.startsWith('blob:') || url?.startsWith('/api/personal/files/')
  const href = own ? url : url ? (safeUrl(url) ?? undefined) : undefined
  let body
  if (item.kind === 'image')
    body = (
      <button className="thumb" onClick={() => setPreview(true)} aria-label={item.name}>
        {href && <img src={href} alt={item.name} />}
      </button>
    )
  else if (item.kind === 'audio')
    body = (
      <div className="audio">
        <audio controls preload="metadata" src={href} aria-label={t('voiceNote')} />
        {item.durationSec !== undefined && (
          <small dir="ltr">
            {Math.floor(item.durationSec / 60)}:
            {String(Math.round(item.durationSec % 60)).padStart(2, '0')}
          </small>
        )}
      </div>
    )
  else if (item.kind === 'location')
    body = (
      <a
        className="chip"
        href={`https://www.google.com/maps?q=${item.lat},${item.lng}`}
        target="_blank"
        rel="noreferrer"
      >
        <MapPin size={16} /> {item.name}
      </a>
    )
  else
    body = (
      <a
        className="chip"
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        download={item.kind === 'file' ? item.name : undefined}
      >
        {item.kind === 'link' ? <Link2 size={16} /> : <FileText size={16} />}
        <span dir="auto">{item.name}</span>
        {item.kind === 'file' && <small dir="ltr">{fileSize(item.size)}</small>}
      </a>
    )
  return (
    <div className={'attachment attachment-' + item.kind}>
      {body}
      {onRemove && (
        <button
          className="icon remove"
          onClick={onRemove}
          aria-label={t('removeAttachment') + ' ' + item.name}
        >
          <X size={14} />
        </button>
      )}
      {preview && (
        <Sheet title={item.name} onClose={() => setPreview(false)}>
          {href && <img className="preview" src={href} alt={item.name} />}
        </Sheet>
      )}
    </div>
  )
}

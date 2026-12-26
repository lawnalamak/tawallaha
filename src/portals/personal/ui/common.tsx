import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, X } from 'lucide-react'
import type { Attachment, RequestStatus } from '../../../../shared/contracts/personal'
import { idb } from '../data/idb'
import { go } from '../lib/router'
import { usePrefs } from './prefs'

/** شعار تولاها: نقطتان والقوس (من public/mark.svg). */
export function Mark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={'mark ' + className}
      width={size}
      height={size}
      viewBox="0 0 76 76"
      aria-hidden="true"
    >
      <circle className="mark-dot" cx="21" cy="22" r="6" />
      <circle className="mark-dot" cx="39" cy="22" r="6" />
      <path
        className="mark-curve"
        d="M2 37Q2 32 7 32H10Q14 32 14.5 36C15 52 49 50 51 37C52 34 44 31 49 26Q52 23 57 28L65 19C70 14 78 20 72 26C57 43 63 59 31 61C13 61 2 50 2 37Z"
      />
    </svg>
  )
}

export function Page({
  title,
  back,
  actions,
  children,
}: {
  title: string
  back?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const { t } = usePrefs()
  return (
    <section className="page">
      <header className="topbar">
        {back !== undefined && (
          <button className="icon" onClick={() => go(back)} aria-label={t('back')}>
            <ArrowRight className="flip" size={22} />
          </button>
        )}
        <h1>{title}</h1>
        {actions}
      </header>
      {children}
    </section>
  )
}

/** ورقة منبثقة من الأسفل تعتمد على dialog: تحصر التركيز وتُغلق بزر Escape. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose(): void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { t } = usePrefs()
  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-body">
        <header>
          <h2>{title}</h2>
          <button className="icon" onClick={onClose} aria-label={t('close')}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Confirm({
  title,
  text,
  yes,
  no,
  onYes,
  onClose,
}: {
  title: string
  text: string
  yes: string
  no: string
  onYes(): void
  onClose(): void
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="row">
        <button
          className="button danger"
          onClick={() => {
            onYes()
            onClose()
          }}
        >
          {yes}
        </button>
        <button className="button quiet" onClick={onClose}>
          {no}
        </button>
      </div>
    </Sheet>
  )
}

export function Status({ status }: { status: RequestStatus }) {
  const { t } = usePrefs()
  return <span className={'status status-' + status}>{t(`st_${status}`)}</span>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange(value: T): void
}) {
  return (
    <fieldset className="segmented">
      <legend>{label}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value} className={o.value === value ? 'on' : ''}>
            <input
              type="radio"
              name={label}
              checked={o.value === value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** رابط عرض للمرفق: من الخادم إن وُجد، وإلا من النسخة المحلية على الجهاز. */
export function useAttachmentUrl(attachment: Attachment) {
  const [url, setUrl] = useState(attachment.url)
  useEffect(() => {
    if (attachment.url) return setUrl(attachment.url)
    let made: string | undefined
    let alive = true
    void idb.get<Blob>('blob:' + attachment.id).then((blob) => {
      if (blob && alive) setUrl((made = URL.createObjectURL(blob)))
    })
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [attachment.id, attachment.url])
  return url
}

/**
 * شخصية تولاها المعتمدة (TW-BRAND-01). الملف الأصلي كما هو: لا قص ولا إعادة رسم،
 * فلا تُوضع داخل دائرة ولا يُغيَّر لونها.
 */
export function Friend({
  size,
  alt = '',
  className = '',
}: {
  size: number
  alt?: string
  className?: string
}) {
  return (
    <img
      className={'friend ' + className}
      src="./brand/friend.webp"
      alt={alt}
      width={size}
      height={size}
      decoding="async"
    />
  )
}

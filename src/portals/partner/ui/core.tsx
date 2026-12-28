import { PartnerError } from '../../../../shared/contracts/partner'
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
  cloneElement,
} from 'react'
import { AlertTriangle, Info, X } from 'lucide-react'
import { errorText, Toast, useApp } from '../app/context'

export function Button({
  variant,
  compact,
  wide,
  busy,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'danger' | 'ghost'
  compact?: boolean
  wide?: boolean
  busy?: boolean
}) {
  const classes = ['btn', variant, compact && 'compact', wide && 'wide', className]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type="button"
      {...rest}
      className={classes}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {children}
    </button>
  )
}

export function Field({
  label,
  hint,
  error,
  optional,
  children,
}: {
  label: string
  hint?: string
  error?: string
  optional?: boolean
  children: ReactElement<Record<string, unknown>>
}) {
  const { t } = useApp()
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional && <span className="muted small"> ({t.common.optional})</span>}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error || hint ? `${id}-note` : undefined,
      })}
      {error ? (
        <span className="err" id={`${id}-note`} role="alert">
          {error}
        </span>
      ) : (
        hint && <small id={`${id}-note`}>{hint}</small>
      )}
    </div>
  )
}

export function Badge({
  tone,
  children,
}: {
  tone?: 'attention' | 'good' | 'bad' | 'quiet'
  children: ReactNode
}) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>
}

export function Notice({ tone, children }: { tone?: 'attention' | 'bad'; children: ReactNode }) {
  const Icon = tone ? AlertTriangle : Info
  return (
    <div className={`notice ${tone ?? ''}`}>
      <Icon size={18} aria-hidden />
      <div>{children}</div>
    </div>
  )
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action}
    </div>
  )
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  const { t } = useApp()
  return (
    <div className="stack" aria-busy="true">
      <span className="sr-only">{t.common.loading}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" />
      ))}
    </div>
  )
}

export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useApp()
  const switchboard = error instanceof PartnerError && error.message === 'switchboard_unavailable'
  return (
    <div className="empty" role="alert">
      <AlertTriangle aria-hidden />
      {switchboard && <h2>{t.intake.downTitle}</h2>}
      <p>{errorText(t, error)}</p>
      <Button variant="primary" onClick={retry}>
        {t.common.retry}
      </Button>
    </div>
  )
}

/** Skeleton, error or content. Stale content stays visible when a refresh fails. */
export function Loaded<T>({
  data,
  error,
  retry,
  rows,
  children,
}: {
  data: T | undefined
  error: unknown
  retry: () => void
  rows?: number
  children: (data: T) => ReactNode
}) {
  if (data === undefined)
    return error ? <ErrorState error={error} retry={retry} /> : <Skeleton rows={rows} />
  return (
    <>
      {error !== undefined && <StaleNotice error={error} retry={retry} />}
      {children(data)}
    </>
  )
}
function StaleNotice({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useApp()
  return (
    <Notice tone="attention">
      {errorText(t, error)}{' '}
      <Button compact variant="ghost" onClick={retry}>
        {t.common.retry}
      </Button>
    </Notice>
  )
}

export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="sheet-head">
        <h2 id={id}>{title}</h2>
        <Button compact variant="ghost" onClick={onClose} aria-label={t.common.close}>
          <X size={18} aria-hidden />
        </Button>
      </div>
      <div className="sheet-body">{children}</div>
      <Toast />
    </dialog>
  )
}

export function PageHead({
  title,
  back,
  children,
}: {
  title: string
  back?: string
  children?: ReactNode
}) {
  const { t } = useApp()
  return (
    <header className="page-head">
      <div>
        {back && (
          <a className="small" href={back}>
            {t.common.back}
          </a>
        )}
        <h1>{title}</h1>
      </div>
      {children && <div className="row">{children}</div>}
    </header>
  )
}

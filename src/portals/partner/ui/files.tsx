import { FileText, Paperclip, X } from 'lucide-react'
import { useId } from 'react'
import { PartnerError, attachment, type Attachment } from '../../../../shared/contracts/partner'
import { errorText, useApp } from '../app/context'

const INLINE_LIMIT = 250 * 1024

export async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > 5 * 1024 * 1024) throw new PartnerError('invalid', 'file_size')
  const base = {
    id: crypto.randomUUID(),
    name: file.name.slice(0, 160),
    type: file.type,
    size: file.size,
  }
  const parsed = attachment.safeParse(base)
  if (!parsed.success) throw new PartnerError('invalid', 'file_type')
  // The preview has no upload service: only small files keep their content.
  const url = file.size <= INLINE_LIMIT ? await dataUrl(file) : undefined
  return { ...parsed.data, url }
}

export const dataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

const safeImage = (url?: string) =>
  url?.startsWith('data:image/') || url?.startsWith('https://') ? url : undefined

export function FileList({ files, onRemove }: { files: Attachment[]; onRemove?: (id: string) => void }) {
  const { t } = useApp()
  if (!files.length) return null
  return (
    <ul className="files">
      {files.map((file) => (
        <li key={file.id}>
          {file.type.startsWith('image/') && safeImage(file.url) ? (
            <img src={file.url} alt="" />
          ) : (
            <FileText size={18} aria-hidden />
          )}
          <span>{file.name}</span>
          {onRemove && (
            <button
              type="button"
              className="btn ghost compact"
              onClick={() => onRemove(file.id)}
              aria-label={`${t.common.remove} ${file.name}`}
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

export function FilePicker({
  files,
  onChange,
  max,
  label,
  hint,
}: {
  files: Attachment[]
  onChange: (files: Attachment[]) => void
  max: number
  label: string
  hint?: string
}) {
  const { t, toast } = useApp()
  const id = useId()
  async function add(list: FileList) {
    try {
      const next = [...files]
      for (const file of list) {
        if (next.length >= max) throw new PartnerError('invalid', 'too_many_files')
        next.push(await readAttachment(file))
      }
      onChange(next)
    } catch (error) {
      toast(errorText(t, error), true)
    }
  }
  return (
    <div className="field">
      <label htmlFor={id} className="btn" style={{ alignSelf: 'flex-start' }}>
        <Paperclip size={16} aria-hidden />
        {label}
      </label>
      <input
        id={id}
        className="sr-only"
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => {
          if (e.target.files) void add(e.target.files)
          e.target.value = ''
        }}
      />
      {hint && <small>{hint}</small>}
      <FileList files={files} onRemove={(removed) => onChange(files.filter((f) => f.id !== removed))} />
    </div>
  )
}

import { useEffect, useState } from 'react'
import { draftUnsaved, fileAtRisk, subscribeDraft } from '../data/draft'
import { usePrefs } from './prefs'

/** تسجيل أو صورة في المسودة لم تُكتب على الجهاز: يُقال ذلك ويُسأل قبل الإغلاق. */
export function UnsavedDraft() {
  const { t } = usePrefs()
  const [, changed] = useState(0)
  useEffect(() => subscribeDraft(() => changed((n) => n + 1)), [])
  const atRisk = fileAtRisk()
  useEffect(() => {
    if (!atRisk) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [atRisk])
  if (!draftUnsaved()) return null
  return (
    <p className="offline unsaved-warning" role="alert">
      {t('unsavedDraft')}
    </p>
  )
}

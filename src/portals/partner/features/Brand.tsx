import { Globe } from 'lucide-react'
import mascot from '../assets/friend.webp'
import { useApp } from '../app/context'
import { href } from '../app/router'

export function Brand() {
  const { t } = useApp()
  return (
    <a className="brand" href={href('')}>
      <img src={mascot} alt="" width={52} height={52} />
      <span>
        <b>{t.app.name}</b>
        <span>{t.app.portal}</span>
      </span>
    </a>
  )
}

export function LanguageButton() {
  const { t, locale, setLocale } = useApp()
  return (
    <button
      type="button"
      className="btn compact"
      lang={locale === 'ar' ? 'en' : 'ar'}
      onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
    >
      <Globe size={15} aria-hidden />
      {t.common.language}
    </button>
  )
}

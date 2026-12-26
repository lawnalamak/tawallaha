/** اللغة والمظهر والترجمة والتنبيهات القصيرة. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ar,
  detectLang,
  isLang,
  LANGUAGES,
  translator,
  type Dict,
  type Lang,
  type Translate,
  type Key,
} from '../i18n'
import { formatters } from '../lib/format'

export type Theme = 'auto' | 'light' | 'dark'

type Prefs = {
  lang: Lang
  chosen: Lang | 'auto'
  setLang(value: Lang | 'auto'): void
  theme: Theme
  setTheme(value: Theme): void
  t: Translate
  fmt: ReturnType<typeof formatters>
  toast(key: Key): void
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* التخزين ممنوع: يبقى الاختيار لهذه الجلسة. */
  }
}

const Context = createContext<Prefs | null>(null)
export function usePrefs() {
  const prefs = useContext(Context)
  if (!prefs) throw new Error('PrefsProvider missing')
  return prefs
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [chosen, setChosen] = useState<Lang | 'auto'>(() => {
    const saved = read('tw.lang')
    return isLang(saved) ? saved : 'auto'
  })
  const lang = chosen === 'auto' ? detectLang(navigator.languages) : chosen
  const [dict, setDict] = useState<{ lang: Lang; words: Dict }>({ lang: 'ar', words: ar })
  const [theme, setThemeState] = useState<Theme>(() => (read('tw.theme') as Theme) || 'auto')
  const [notice, setNotice] = useState<Key | null>(null)
  const timer = useRef(0)

  useEffect(() => {
    let alive = true
    void LANGUAGES[lang]
      .load()
      .then((words) => alive && setDict({ lang, words }))
      // بلا اتصال قبل تخزين ملف اللغة: نبقى على العربية بدل شاشة فارغة.
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [lang])

  useEffect(() => {
    document.documentElement.lang = dict.lang
    document.documentElement.dir = LANGUAGES[dict.lang].dir
    document.title = dict.words.appName
  }, [dict])

  useEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }, [theme])

  const value = useMemo<Prefs>(
    () => ({
      lang: dict.lang,
      chosen,
      setLang(next) {
        write('tw.lang', next)
        setChosen(next)
      },
      theme,
      setTheme(next) {
        write('tw.theme', next)
        setThemeState(next)
      },
      t: translator(dict.words),
      fmt: formatters(dict.lang),
      toast(key) {
        clearTimeout(timer.current)
        setNotice(key)
        timer.current = window.setTimeout(() => setNotice(null), 4000)
      },
    }),
    [dict, chosen, theme],
  )

  return (
    <Context.Provider value={value}>
      {children}
      <div className="toast-zone" role="status" aria-live="polite">
        {notice && <p className="toast">{value.t(notice)}</p>}
      </div>
    </Context.Provider>
  )
}

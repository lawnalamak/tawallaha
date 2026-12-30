import type { SimulatorKey } from '../simulator/words'
import ar from './ar'

/** مفاتيح المحاكي تُضاف قيمها في بناء الاختبار وحده (simulator/index.ts). */
export type Key = keyof typeof ar | SimulatorKey
export type Dict = Record<keyof typeof ar, string>

/** لإضافة لغة: ملف بنوع Dict ثم سطر هنا. فحص الأنواع يمنع أي نقص. */
export const LANGUAGES = {
  ar: {
    label: 'العربية',
    dir: 'rtl',
    locale: 'ar-SA-u-ca-gregory-nu-latn',
    load: async () => ar as Dict,
  },
  en: {
    label: 'English',
    dir: 'ltr',
    locale: 'en-GB',
    load: async () => (await import('./en')).default,
  },
  ur: {
    label: 'اردو',
    dir: 'rtl',
    locale: 'ur-PK-u-nu-latn',
    load: async () => (await import('./ur')).default,
  },
  hi: { label: 'हिन्दी', dir: 'ltr', locale: 'hi-IN', load: async () => (await import('./hi')).default },
  bn: { label: 'বাংলা', dir: 'ltr', locale: 'bn-BD', load: async () => (await import('./bn')).default },
} as const satisfies Record<
  string,
  { label: string; dir: 'rtl' | 'ltr'; locale: string; load: () => Promise<Dict> }
>

export type Lang = keyof typeof LANGUAGES
export const isLang = (value: unknown): value is Lang =>
  typeof value === 'string' && Object.hasOwn(LANGUAGES, value)

/** أول لغة مدعومة في تفضيلات الجهاز، وإلا العربية. */
export function detectLang(preferred: readonly string[]): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0]
    if (isLang(base)) return base
  }
  return 'ar'
}

export type Translate = (key: Key, params?: Record<string, string | number>) => string
export const translator =
  (dict: Dict): Translate =>
  (key, params) =>
    (dict as Record<Key, string>)[key].replace(/\{(\w+)\}/g, (all, name) =>
      String(params?.[name] ?? all),
    )

export { ar }

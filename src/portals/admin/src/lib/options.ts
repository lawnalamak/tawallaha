import { REQUEST_STATUSES, STATUS_INFO } from '../../../../../shared/contracts/admin/index.js'
import type { Lang } from './i18n.js'

/** Reference lists shared by the filters and the demo generator. */
export const CITIES = ['الرياض', 'جدة', 'الدمام', 'مكة', 'المدينة', 'أبها', 'تبوك', 'بريدة'] as const
export const CATEGORIES = ['صيانة منزلية', 'سيارات', 'نقل أثاث', 'تنظيف', 'حجوزات', 'طباعة', 'تكييف', 'إلكترونيات'] as const

export const cityOptions = CITIES.map((c) => [c, c] as [string, string])
export const categoryOptions = CATEGORIES.map((c) => [c, c] as [string, string])
export const statusOptions = (lang: Lang) => REQUEST_STATUSES.map((s) => [s, STATUS_INFO[s][lang]] as [string, string])

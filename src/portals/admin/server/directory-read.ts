/**
 * What `AdminRead` answers over the partner directory the WhatsApp Worker already keeps. directory-worker.ts
 * mounts it on a named export of the console's own reader Worker, so nothing public reaches it.
 *
 * It holds no copy: every read asks the directory and forgets. The one command it can send is `list`, which does
 * not write. The answer is what the console may have of an entry: never the name (the directory does not say
 * whether it is a company's), the key, or the chat id.
 */
import type { PartnerRow } from '../../../../shared/contracts/admin/index.js'

/**
 * The directory lists by place only: an entry is returned when its city is named in the summary it is asked with.
 * There is no way to ask for all, so this list is what can be seen, and the answer says it is a part.
 */
export const SEARCHED_CITIES = [
  'الرياض', 'جدة', 'مكة المكرمة', 'المدينة المنورة', 'الدمام', 'الخبر', 'الظهران', 'الأحساء', 'الهفوف', 'المبرز',
  'القطيف', 'الجبيل', 'رأس تنورة', 'بقيق', 'الخفجي', 'النعيرية', 'حفر الباطن', 'الطائف', 'رابغ', 'القنفذة', 'الليث',
  'تبوك', 'ضباء', 'الوجه', 'أملج', 'تيماء', 'حقل', 'نيوم', 'بريدة', 'عنيزة', 'الرس', 'البكيرية', 'المذنب',
  'حائل', 'بقعاء', 'الخرج', 'الدرعية', 'المزاحمية', 'الدوادمي', 'المجمعة', 'الزلفي', 'شقراء', 'وادي الدواسر',
  'الأفلاج', 'حوطة بني تميم', 'عفيف', 'أبها', 'خميس مشيط', 'أحد رفيدة', 'محايل عسير', 'بيشة', 'النماص',
  'الباحة', 'بلجرشي', 'المخواة', 'جازان', 'جيزان', 'صبيا', 'أبو عريش', 'صامطة', 'بيش', 'نجران', 'شرورة',
  'عرعر', 'رفحاء', 'طريف', 'سكاكا', 'دومة الجندل', 'القريات', 'طبرجل', 'ينبع', 'العلا', 'بدر', 'خيبر',
  'Riyadh', 'Jeddah', 'Makkah', 'Mecca', 'Madinah', 'Medina', 'Dammam', 'Khobar', 'Dhahran', 'Ahsa', 'Hofuf',
  'Qatif', 'Jubail', 'Taif', 'Tabuk', 'Buraidah', 'Unaizah', 'Hail', 'Kharj', 'Abha', 'Khamis Mushait', 'Jazan',
  'Jizan', 'Najran', 'Yanbu', 'Baha', 'Arar', 'Sakaka', 'Hafar Al Batin', 'AlUla', 'NEOM',
] as const

/** The existing `registry` of server/wa/network.ts, reduced to the one command used here. */
export type ReadDirectory<Env> = (env: Env, command: { op: 'list'; owner: string; summary: string }) => Promise<unknown>

const text = (value: unknown) => {
  if (typeof value !== 'string' || !value) throw new Error('malformed directory entry')
  return value
}

/**
 * The chat id is 256 bits that only this Worker's namespace can relate to anyone, so its digest needs no secret.
 * Letters only: an id with a long run of digits would read as a phone number.
 */
async function publicId(chat: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chat)))
  return 'pt_' + Array.from(digest.slice(0, 12), (byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('')
}

async function row(entry: unknown, now: number): Promise<PartnerRow> {
  const { id, city, service, expires } = (entry ?? {}) as Record<string, unknown>
  if (typeof expires !== 'number') throw new Error('malformed directory entry')
  return { id: await publicId(text(id)), city: text(city), services: [text(service)], available: expires > now }
}

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

export function directoryReader<Env>(read: ReadDirectory<Env>) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      if (request.method !== 'GET' || new URL(request.url).pathname !== '/v1/partners') return reply(404, {})
      try {
        // No owner: nobody is left out of the reading.
        const entries = await read(env, { op: 'list', owner: '', summary: SEARCHED_CITIES.join(' ') })
        if (!Array.isArray(entries)) throw new Error('malformed directory')
        const asOf = Date.now()
        const rows = await Promise.all(entries.map((entry) => row(entry, asOf)))
        // Only those active now are kept there, so the reading says nothing about an earlier time.
        return reply(200, { rows, asOf, since: asOf, partial: true })
      } catch {
        return reply(503, {})
      }
    },
  }
}

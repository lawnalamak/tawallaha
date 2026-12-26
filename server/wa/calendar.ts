import { digits, minute, parseTime, type Tasks } from './tasks.js'

type Cadence = 'DAILY' | 'WEEKLY'
export type CalendarFile = {
  token: string
  expires: number
  start: number
  note: string
  frequency: Cadence
}
const days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
const english = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const normalize = (word: string) => word.toLowerCase().replace(/[أإ]/gu, 'ا').replace(/ة/g, 'ه')
export function calendarCommand(s: Tasks, text: string, now: number, base: string) {
  const raw = digits(text.trim())
    .replace(/\s+/gu, ' ')
    .replace(/^ذكّرني/u, 'ذكرني')
  if (!/^(?:ذكرني |remind me )/iu.test(raw)) return
  const en = /^remind me /i.test(raw)
  const cadence = raw.match(
    /(?:^| )(كل (?:يوم(?: (?:ال)?(?:[اأ]حد|[اإ]ثنين|ثلاثاء|[اأ]ربعاء|خميس|جمعة|سبت))?|[اأ]سبوع|(?:ال)?(?:[اأ]حد|[اإ]ثنين|ثلاثاء|[اأ]ربعاء|خميس|جمع[ةه]|سبت))|يومي[ًا]*|أسبوعي[ًا]*|every (?:day|week|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekly)(?= |$)/iu,
  )
  if (!cadence) return
  const invalid = en
    ? 'Include a day and a clear time, e.g. “Remind me every Sunday at 9 am to call Dad”.'
    : 'حدّد وقت التذكير مثل «ذكرني كل أحد الساعة ٩ الصبح أكلم أبوي».'
  const day = normalize(cadence[1].replace(/^(كل (?:يوم )?|every )/i, ''))
  const weekday = en
    ? english.indexOf(day)
    : days.findIndex((d) => normalize(d) === day || normalize(d.slice(2)) === day)
  const frequency = weekday >= 0 || /week|[أا]سبوع/i.test(cadence[1]) ? 'WEEKLY' : 'DAILY'
  const rest = raw.replace(cadence[0], '').replace(/^(?:ذكرني |remind me )/i, '')
  const when = rest.match(
    /(?:^| )(?:(?:الساعة|الساعه|at) )?(\d{1,2}(?::\d\d)?\s*(?:صباحًا|صباحا|الصبح|صباح|المساء|مساءً|مساء|ص|م|am|pm)|\d{1,2}:\d\d)(?= |$)/iu,
  )
  if (!when) return invalid
  const note = rest.replace(when[0], '').trim()
  if (
    !/\p{L}/u.test(note) ||
    note.length > 160 ||
    /https?:|(?:\d[ -]*){7}|[\p{Cc}\p{Cf}]|كل يوم|every |ساعة|الساعة|\b(?:am|pm)\b/iu.test(note)
  )
    return invalid
  const parsed = parseTime((en ? 'remind me at ' : 'ذكرني الساعة ') + when[1] + ' ' + note, now)
  if (!parsed) return invalid
  let start = parsed.due
  if (weekday >= 0) {
    const current = new Date(start + 180 * minute).getUTCDay()
    start += ((weekday - current + 7) % 7) * 1440 * minute
  }
  const token = crypto.randomUUID().replaceAll('-', '')
  s.calendars = [
    ...(s.calendars ?? []).filter((c) => c.expires > now).slice(-4),
    { token, expires: now + 15 * minute, start, note, frequency },
  ]
  const time = new Date(start + 180 * minute).toISOString().slice(11, 16)
  const label =
    frequency === 'DAILY'
      ? en
        ? 'Daily'
        : 'كل يوم'
      : en
        ? 'Every ' + english[new Date(start + 180 * minute).getUTCDay()]
        : 'كل ' + days[new Date(start + 180 * minute).getUTCDay()]
  return (
    (en
      ? label +
        ' at ' +
        time +
        ' Riyadh time. Open this private link within 15 minutes and add the reminder to your calendar. Notifications come from your device, not WhatsApp.'
      : label +
        ' الساعة ' +
        time +
        ' بتوقيت الرياض. افتح الرابط الخاص خلال ١٥ دقيقة وأضف التذكير لتقويم جوالك. التنبيه من التقويم بعد الحفظ، ما تفعل على واتساب.') +
    '\n' +
    base +
    '/' +
    token
  )
}
const stamp = (t: number) =>
  new Date(t)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z/, 'Z')
function fold(value: string) {
  let line = '',
    length = 0
  const encoder = new TextEncoder()
  for (const char of value) {
    const bytes = encoder.encode(char).length
    if (length + bytes > 75) {
      line += '\r\n '
      length = 1
    }
    length += bytes
    line += char
  }
  return line
}
export function calendarResponse(c: CalendarFile) {
  const title = c.note.replace(/[\\,;]/g, (ch) => '\\' + ch)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tawallaha//Reminders//EN',
    'BEGIN:VEVENT',
    'UID:' + c.token + '@tawallaha',
    'DTSTAMP:' + stamp(Date.now()),
    'DTSTART:' + stamp(c.start),
    'DTEND:' + stamp(c.start + 5 * minute),
    'RRULE:FREQ=' + c.frequency,
    'SUMMARY:' + title,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:PT0S',
    'DESCRIPTION:' + title,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
  return new Response(lines.map(fold).join('\r\n'), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'attachment; filename="tawallaha.ics"',
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    },
  })
}

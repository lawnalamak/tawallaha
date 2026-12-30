type CalendarEvent = {
  id: string
  title: string
  start: string
  durationMin?: number
  location?: string
  repeat?: 'none' | 'daily' | 'weekly'
}

const stamp = (date: Date) =>
  date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
const escape = (value: string) =>
  value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

/** RFC 5545 يطلب طي الأسطر عند ٧٥ بايت دون قطع حرف. */
function fold(line: string) {
  const encoder = new TextEncoder()
  let out = ''
  let width = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    if (width + size > 74) {
      out += '\r\n '
      width = 1
    }
    out += char
    width += size
  }
  return out
}

export function calendarFile(event: CalendarEvent, now = new Date()) {
  const start = new Date(event.start)
  const end = new Date(start.getTime() + (event.durationMin ?? 30) * 60_000)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tawallaha//Personal//AR',
    'BEGIN:VEVENT',
    'UID:' + event.id + '@tawallaha.com',
    'DTSTAMP:' + stamp(now),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(end),
    'SUMMARY:' + escape(event.title),
    ...(event.location ? ['LOCATION:' + escape(event.location)] : []),
    ...(event.repeat && event.repeat !== 'none' ? ['RRULE:FREQ=' + event.repeat.toUpperCase()] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:' + escape(event.title),
    'TRIGGER:-PT' + (event.durationMin ? 60 : 0) + 'M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

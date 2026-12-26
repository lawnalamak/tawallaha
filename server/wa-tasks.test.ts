import { test } from 'node:test'
import assert from 'node:assert/strict'
import { minute, prune, wake, reminderCommand, type Tasks } from './wa/tasks.js'
import { addOffer, quoteCommand, compare } from './wa/quotes.js'
const now = Date.parse('2026-12-26T12:00:00Z')
const base = 'https://pilot.example/q/id'
test('Riyadh reminders accept both sentence orders and enforce delivery window', () => {
  const s: Tasks = {}
  assert.match(reminderCommand(s, 'ذكرني الساعة ٧ مساء أتصل بالمحل', now)!, /19:00/)
  assert.match(reminderCommand(s, 'ذكرني أراجع الطلب بعد ١٠ دقائق', now)!, /15:10/)
  assert.equal(s.reminders![0].note, 'أراجع الطلب')
  assert.equal(wake(s, Infinity), now + 10 * minute)
  assert.match(reminderCommand(s, 'Remind me to call John in 23 hours', now)!, /call John/)
  assert.match(reminderCommand(s, 'ذكرني بعد ٢٤ ساعة أتصل', now)!, /أحتاج/)
  assert.match(reminderCommand(s, 'ذكرني الساعة ٧ أتصل', now)!, /أحتاج/)
  s.lastInbound = now / 1000 - 7200
  assert.match(reminderCommand(s, 'Remind me in 23 hours to call', now)!, /Please/)
  assert.equal(s.reminders!.length, 3)
})
test('private information, stale and replaced drafts cannot be approved', () => {
  const s: Tasks = {}
  const say = (text: string, t = now) => quoteCommand(s, text, t, base)!
  for (const detail of ['جوال ٠٥٥٥٥٥٥٥٥٥', 'ميزانيتي ٤٠٠ ريال', 'شارع الملك', 'https://test.example']) {
    say('اجمع لي عروض لنقل أثاث')
    assert.doesNotMatch(say('عدل الطلب ' + detail), /اعتمد الرابط/)
    assert.doesNotMatch(say('اعتمد الرابط'), /https/)
  }
  say('اجمع لي عروض لنقل أثاث')
  assert.doesNotMatch(say('اعتمد الرابط', now + 15 * minute), /https/)
  prune(s, now + 16 * minute)
  assert.ok(!s.proposal)
})
test('quotes compare like for like and cap submissions, then expire with recipient', () => {
  const s: Tasks = {}
  quoteCommand(s, 'اجمع لي عروض لصيانة مكيف', now, base)
  quoteCommand(s, 'اعتمد الرابط', now, base)
  const c = s.collection!
  s.recipient = 'fixture'
  const send = (n: number, price: number, kind = 'total', currency = 'SAR') =>
    addOffer(
      c,
      new URLSearchParams({
        name: 'Provider ' + n,
        price: String(price),
        kind,
        currency,
        slot: '15:00',
        nonce: String(n).padStart(32, '0'),
        agree: 'yes',
      }),
      now,
    )
  assert.equal(send(1, 25, 'visit'), 201)
  assert.equal(send(2, 150), 201)
  assert.equal(send(2, 140), 400)
  assert.equal(send(3, 100, 'total', 'USD'), 201)
  assert.doesNotMatch(compare(c), /أقل سعر/)
  assert.equal(send(4, 120), 201)
  assert.match(compare(c), /أقل سعر كامل · 120 SAR · #4/)
  assert.match(quoteCommand(s, 'فاوض العرض ١', now, base)!, /الكشف/)
  assert.match(quoteCommand(s, 'فاوض العرض ٤', now, base)!, /تخفيض/)
  for (let i = 5; i <= 8; i++) assert.equal(send(i, 200), 201)
  assert.equal(send(9, 250), 409)
  prune(s, now + 360 * minute)
  assert.ok(!s.collection && !s.recipient)
})

import { calendarCommand, calendarResponse } from './wa/calendar.js'
import { prepareInvites, reserveInvite, noResponse } from './wa/network.js'
test('daily and weekly imports use Riyadh time, no WhatsApp scheduling or calendar line injection', async () => {
  const s: Tasks = {}
  assert.match(calendarCommand(s, 'ذكرني كل يوم الساعة ٩ الصبح أكلم أبوي', now, base)!, /09:00/)
  assert.match(calendarCommand(s, 'ذكرني كل أحد الساعة ٧ مساء أراجع الطلب', now, base)!, /19:00/)
  assert.match(calendarCommand(s, 'Remind me every Monday at 8 am to call Dad', now, base)!, /08:00/)
  assert.match(calendarCommand(s, 'ذكرني كل يوم الساعة ٧ أكلم أخوي', now, base)!, /حدّد/)
  assert.equal(s.reminders, undefined)
  assert.equal(s.calendars!.length, 3)
  const [daily, weekly, english] = s.calendars!
  const data = await calendarResponse(daily).text()
  assert.match(data, /DTSTART:20261227T060000Z/)
  assert.match(data, /RRULE:FREQ=DAILY/)
  assert.match(data, /SUMMARY:أكلم أبوي/)
  assert.match(await calendarResponse(weekly).text(), /DTSTART:20261227T160000Z/)
  assert.match(await calendarResponse(english).text(), /DTSTART:20261228T050000Z/)
  assert.equal(wake(s, Infinity), now + 15 * minute)
  prune(s, now + 15 * minute)
  assert.equal(s.calendars!.length, 0)
})
test('expired approval cannot dispatch, delayed updates, invitation cap and duplicate followups', () => {
  const candidate = {
    id: 'abc',
    name: 'ورشة',
    city: 'الرياض',
    service: 'بنشر',
    expires: now + 360 * minute,
    key: 'key',
  }
  const s: Tasks = {
    proposal: {
      summary: 'بنشر في الرياض',
      language: 'ar',
      until: now + 15 * minute,
      matches: { list: [candidate], until: now + 5 * minute },
    },
  }
  assert.equal(typeof prepareInvites(s, now + 5 * minute, 'owner'), 'string')
  assert.ok(Array.isArray(prepareInvites(s, now, 'owner')))
  assert.equal(wake(s, Infinity), now + 10 * minute)
  assert.match(noResponse(s.collection!), /ما وصل/)
  const provider: Tasks = {
    profile: { number: 'test', until: now, session: '', active: candidate, invitations: [] },
  }
  const m = { providerKey: 'key', ticket: '1', owner: 'owner', followup: false }
  assert.ok(reserveInvite(provider, m, now))
  assert.ok(!reserveInvite(provider, m, now))
  assert.ok(reserveInvite(provider, { ...m, followup: true }, now))
  assert.ok(!reserveInvite(provider, { ...m, followup: true }, now))
  for (let i = 2; i <= 5; i++) assert.ok(reserveInvite(provider, { ...m, ticket: String(i) }, now))
  assert.ok(!reserveInvite(provider, { ...m, ticket: '6' }, now))
})

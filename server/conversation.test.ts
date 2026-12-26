import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openStore } from './store.js'
import { emptyThread, respond } from './conversation.js'
import { visibleJob } from './workflow.js'
const now = new Date('2026-12-01T10:00:00Z')
const first = 'مكيف المجلس يطلع هواء حار أبي أحد يجي اليوم بعد المغرب، ما أبي اتصالات'
test('a sender uses text alone from request to simulated appointment', () => {
  const session = emptyThread()
  function say(text: string) {
    return respond(session, text, now).messages.at(-1)!.text
  }
  assert.match(say(first), /وش الحي/)
  assert.match(say('الفناتير، سبليت حدي ٩٠ ريال'), /أرسل التفاصيل/)
  assert.equal(!!session.job, false)
  assert.match(say('ايه'), /للكشف فقط/)
  assert.equal(visibleJob(session.job!, 'ac-1', now)?.draft.budget, undefined)
  assert.match(say('فاوض الأرخص'), /75 ريال/)
  assert.match(say('احجز الأرخص'), /أؤكد/)
  assert.equal(session.job?.status, 'offers')
  assert.match(say('لا تحجز'), /ما اعتمدت/)
  assert.match(say('نعم'), /ما اعتمدت/)
  assert.match(say('فني التبريد'), /75 ريال/)
  assert.match(say('أكد'), /تأكيد تجريبي/)
  assert.equal(session.job?.status, 'confirmed')
})
test('device conversations stay separate and retries do not double-send', (t) => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = randomUUID(),
    b = randomUUID(),
    id = randomUUID()
  const sent = db.inbox.send(a, id, first, 0, now)
  assert.deepEqual(db.inbox.send(a, id, first, 0, now), sent)
  assert.throws(() => db.inbox.send(a, randomUUID(), 'نعم', 0, now), /وصل رد/)
  assert.equal(db.inbox.view(b).messages.length, 0)
  assert.equal(db.inbox.view(a).messages.length, 2)
  assert.equal(db.all().length, 0)
})
test('safety, natural corrections and expired offers', () => {
  const s = emptyThread()
  const say = (m: string, at = now) => respond(s, m, at).messages.at(-1)!.text
  assert.match(say('سيارتي تعطلت'), /آمن/)
  assert.match(say('لا'), /الطوارئ/)
  assert.match(say('أبي أطبع ٣٠ نسخة في الفناتير اليوم'), /أرسل/)
  const change = say('بدلها ٤٠ نسخة في الدفي بكرة')
  assert.match(change, /40 نسخة/)
  assert.doesNotMatch(change, /30 نسخة|الفناتير/)
  assert.match(say('ارسل'), /المحاكاة/)
  assert.match(say('الثاني'), /أؤكد/)
  assert.match(say('نعم', new Date(now.getTime() + 86400001)), /انتهت/)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { businessNotice, speakingAsStore } from './wa/business-notice.js'
import { assist } from './wa/agents.js'
import { A, B, world } from './wa-partner-harness'

const hours = '🕛 ساعات العمل:\nالسبت – الخميس\n2:00 م – 10:00 م'
const away = 'أهلاً بك في متجر المثال 🌷\nوصلتنا رسالتك خارج ساعات العمل، ونعتذر عن تأخر رد الموظف.\nساعات العمل يوميًا من ١٠ صباحًا إلى ٩ مساءً.\nاكتب تفاصيل طلبك أو استفسارك هنا.'
const route = (reply: string, role = 'answer') => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text',
    text: JSON.stringify({ role, language: 'ar', publicQuery: '', reply }),
  }] }],
})

test('an hours card and an away reply around verification start no bot loop', async (t) => {
  const w = await world(t)
  const calls: unknown[] = []
  w.answer((body) => { calls.push(body.input); return route('شكراً لتواصلك مع متجر المثال') })
  await w.writeRaw(w.room(A), 'partner-flags', { codeUntil: Date.now() + 60000 })
  for (const text of [hours, 'مرحباً 👋\n' + hours, away]) await w.say(A, text)
  await w.settle(A)
  assert.equal(calls.length, 0)
  assert.deepEqual(w.texts(A), [])
  assert.deepEqual((await w.read(A))?.history ?? [], [])
  assert.ok((await w.raw(w.room(A), 'partner-flags')).codeUntil)
  await w.say(A, 'متى يفتح متجر المثال؟')
  await w.settle(A)
  assert.equal(calls.length, 1)
  assert.equal(w.texts(A).length, 1)
  assert.doesNotMatch(w.texts(A)[0], /لتواصلك مع متجر/)
  assert.deepEqual(w.texts(B), [])
})

test('a customer asking about a shop gets a response even after a notice', async (t) => {
  const w = await world(t)
  const inputs: unknown[] = []
  w.answer((body) => { inputs.push(body.input); return route('الدوام يبدأ الساعة الثانية ظهرًا.') })
  await w.say(A, hours)
  await w.say(A, 'متى يفتح؟\n' + hours)
  await w.settle(A)
  assert.equal(inputs.length, 1)
  assert.deepEqual(w.texts(A), ['الدوام يبدأ الساعة الثانية ظهرًا.'])
})

test('recognises notices by content without silencing business users', () => {
  for (const s of [away, hours, 'أهلًا بك في متجر المثال 🌷', 'مرحبًا 👋\n' + hours,
    'Thanks for contacting our team. We will reply tomorrow.',
    'Business hours: Monday to Friday 9:00 am to 5:00 pm']) assert.equal(businessNotice(s), true, s)
  for (const s of ['مرحباً 👋', 'السلام عليكم', 'متى ساعات العمل؟', 'أهلاً بك في متجر المثال. أبي مساعدة', 'ساعات العمل من ٢ إلى ١٠ هل يناسبك',
    'اكتب لي رد غياب', 'متاح', 'احتاج موظف خارج ساعات العمل', away + '\nترجم هذا',
    'ساعات العمل: ٩-٥. أبي فني بعد الدوام', 'What are your business hours?']) assert.equal(businessNotice(s), false, s)
  assert.ok(speakingAsStore('شكرًا لتواصلك مع متجر المثال'))
  assert.equal(speakingAsStore('المتجر يفتح الساعة ٢'), false)
})

test('an old automatic exchange cannot poison a new request or hide a draft', async () => {
  const hello = 'مرحبا بك في متجر المثال'
  const calls: unknown[] = []
  const run = (role: string, text: string) =>
    assist({ key: 'fixture', model: 'fixture', search: false }, [
      { role: 'user', content: 'أحتاج مصور في جدة' },
      { role: 'assistant', content: 'أي يوم؟' },
      { role: 'user', content: away },
      { role: 'assistant', content: 'دوامنا من ١٠ إلى ٩' },
    ], text, async (_, init) => {
      calls.push(JSON.parse(String(init?.body)).input)
      return Response.json(route(hello, role))
    })
  assert.doesNotMatch(await run('answer', 'السبت'), /متجر المثال/)
  assert.match(JSON.stringify(calls), /مصور/)
  assert.doesNotMatch(JSON.stringify(calls), /دوامنا|متجر المثال/)
  assert.match(await run('draft', 'اكتب لي رسالة ترحيب لمتجري'), /مسودة[\s\S]*متجر المثال/)
})

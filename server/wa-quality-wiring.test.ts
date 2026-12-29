// The reply path with the pieces wired, through the real worker. Model and Meta are mocked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { world, sleep } from './wa-partner-harness.js'

const route = (extra: object) => ({
  status: 'completed',
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({
            service: '',
            city: '',
            role: 'answer',
            language: 'ar',
            reply: 'تمام.',
            publicQuery: '',
            ...extra,
          }),
        },
      ],
    },
  ],
})

test('a shop’s automatic message gets no reply and stays out of later requests', async (t) => {
  const w = await world(t, { AUDIENCE: 'public', PUBLIC_FROM: '2026-01-01T00:00:00Z' })
  const seen: string[] = []
  w.answer((body: any) => {
    seen.push(JSON.stringify(body.input ?? ''))
    return route({ reply: 'الساعة ٩.' })
  })
  const from = '966533333301'
  await w.say(
    from,
    'أهلاً بكم في مغسلة النخيل، أوقات الدوام من ٩ صباحاً إلى ١١ مساءً. سيتم الرد عليكم في أقرب وقت.',
  )
  await sleep(1500)
  assert.deepEqual(w.texts(from), [])
  assert.equal(seen.length, 0)
  await w.say(from, 'متى يفتحون؟')
  await w.settle(from)
  assert.equal(w.texts(from).length, 1)
  assert.doesNotMatch(seen.join(), /مغسلة النخيل/)
})

test('a personal value in the words still stops the search, an added punctuation does not', async (t) => {
  const w = await world(t, {
    AUDIENCE: 'public',
    PUBLIC_FROM: '2026-01-01T00:00:00Z',
    ENABLE_SEARCH: 'on',
  })
  const queries: string[] = []
  w.answer((body: any) => {
    if (body.tools) {
      queries.push(JSON.stringify(body.input))
      return { status: 'completed', output: [] }
    }
    return route({ role: 'search', reply: '', publicQuery: 'مطعم ٥:٣٠ بالخبر' })
  })
  await w.say('966533333302', 'أبي مطعم يفتح ٥:٣٠ بالخبر، رقمي هو 0551234567')
  await w.settle('966533333302')
  assert.equal(queries.length, 0)
  await w.say('966533333303', 'أبي مطعم يفتح ٥:٣٠ بالخبر')
  await w.settle('966533333303')
  assert.equal(queries.length, 1)
})
test('live features give a short welcome and preserve a necessary product question', async (t) => {
  const w = await world(t, {
    AUDIENCE: 'public',
    PUBLIC_FROM: '2026-01-01T00:00:00Z',
    ENABLE_SEARCH: 'on',
    ENABLE_MEDIA: 'on',
    PARTNER_NETWORK: 'on',
  })
  const from = '966533333304'
  await w.say(from, 'السلام عليكم')
  await w.settle(from)
  const hello = w.texts(from)[0]
  assert.match(hello, /وعليكم السلام.*تولاها/)
  assert.match(hello, /أبحث.*أقارن/)
  assert.ok(hello.length <= 160)
  assert.doesNotMatch(hello, /المسجّلين/)
  w.answer(() => route({
    service: 'صدام كامري ٢٠٢١', city: 'جدة', role: 'clarify',
    reply: 'أهلاً بك! أنا تولاها. تبيه أمامي ولا خلفي؟',
  }))
  await w.say(from, 'أبي صدام كامري ٢٠٢١ بجدة')
  await w.settle(from)
  assert.equal(w.texts(from)[1], 'تبيه أمامي ولا خلفي؟')
  assert.equal((await w.read(from))?.proposal, undefined)
})

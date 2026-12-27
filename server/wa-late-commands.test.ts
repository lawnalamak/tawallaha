// TA-21: a command sent before the open draft or link existed must neither close nor approve it.
// Meta's send time and arrival order are set by hand. Mocked model and Graph; invitations closed.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { A, B, CUSTOMER, OUTSIDE, until, world, type World } from './wa-partner-harness'

const open = (t: TestContext, over: Record<string, string> = {}) =>
  world(t, { PILOT_SENDERS: [A, B, OUTSIDE, CUSTOMER].join(','), ...over })

const furniture = 'اجمع لي عروض لنقل عفش في الرياض'
const cooling = 'اجمع لي عروض لصيانة مكيف في الرياض'
const older = /ما أقدر أتأكد إن .* بعد طلبك الحالي/

/** `ago` is how many seconds before now Meta says the message was sent. */
async function send(w: World, message: string, ago?: number) {
  const before = w.texts(CUSTOMER).length
  await w.say(CUSTOMER, message, ago === undefined ? undefined : Date.now() - ago * 1000)
  await until(async () => w.texts(CUSTOMER).length > before, 'a reply to ' + message)
  await w.settle(CUSTOMER)
  return w.texts(CUSTOMER).slice(before).join('\n')
}
const state = (w: World) => w.read(CUSTOMER)
const draft = async (w: World) => (await state(w)).proposal
const link = async (w: World) => (await state(w)).collection
const nobodyElse = (w: World) =>
  assert.equal(w.texts(A).length + w.texts(B).length + w.texts(OUTSIDE).length, 0)
/** Sends several texts stamped with one and the same second. */
async function sameSecond(w: World, first: string, then: string[]) {
  const at = Date.now()
  const replies: string[] = []
  for (const message of [first, ...then]) {
    const before = w.texts(CUSTOMER).length
    await w.say(CUSTOMER, message, at)
    await until(async () => w.texts(CUSTOMER).length > before, 'a reply to ' + message)
    await w.settle(CUSTOMER)
    replies.push(w.texts(CUSTOMER).slice(before).join('\n'))
  }
  return replies
}

test('a close command sent before the draft does not cancel it; a later one does', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  for (const late of ['إلغاء الطلب', 'ألغ الطلب', 'قفل الرابط', 'cancel request']) {
    const reply = await send(w, late, 40)
    assert.ok((await draft(w))?.summary.includes('عفش'), late)
    assert.match(reply, /ما أقدر أتأكد|cannot tell/, late)
  }
  assert.match(await send(w, 'إلغاء الطلب'), /أغلقت الطلب/)
  assert.equal(await draft(w), undefined)
  nobodyElse(w)
})

test('an approval sent before the draft does not approve it', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const reply = await send(w, 'اعتمد الرابط', 40)
  assert.match(reply, older)
  assert.match(reply, /عفش/)
  assert.equal(await link(w), undefined)
  assert.ok(await draft(w))
  assert.match(await send(w, 'اعتمد الرابط'), /\/q\//)
})

test('an approval sent before the preview was made cannot be about it', async (t) => {
  const w = await open(t)
  // Asked 30 seconds ago, processed now: a reply stamped 10 seconds ago never saw the preview
  await send(w, furniture, 30)
  assert.match(await send(w, 'اعتمد الرابط', 10), older)
  assert.equal(await link(w), undefined)
})

test('after an edit, the approval of the earlier text does not approve the new one', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'عدّل الطلب نقل عفش من الرياض إلى جدة', 5)
  assert.match(await send(w, 'اعتمد الرابط', 20), older)
  assert.equal(await link(w), undefined)
  assert.ok((await draft(w)).summary.includes('جدة'))
})

test('an equal timestamp is not proof of order: nothing is cancelled or approved', async (t) => {
  const w = await open(t)
  const [, cancel, approve] = await sameSecond(w, furniture, ['إلغاء الطلب', 'اعتمد الرابط'])
  assert.match(cancel, older)
  assert.match(approve, older)
  assert.ok(await draft(w))
  assert.equal(await link(w), undefined)
  assert.match(await send(w, 'اعتمد الرابط'), /\/q\//)
})

test('an older request does not replace a newer draft', async (t) => {
  const w = await open(t)
  await send(w, cooling, 10)
  for (const late of [furniture, 'طلب جديد', 'طلب جديد: أبي نقل عفش']) {
    const reply = await send(w, late, 20)
    assert.ok((await draft(w))?.summary.includes('مكيف'), late)
    assert.match(reply, older, late)
  }
})

test('a cancel that arrives before the request it followed keeps that request closed', async (t) => {
  const w = await open(t)
  await send(w, 'إلغاء الطلب', 10)
  const reply = await send(w, furniture, 20)
  assert.equal(await draft(w), undefined)
  assert.match(reply, /أقدم من إلغائك/)
  // A request made after the cancellation opens as usual
  await send(w, furniture)
  assert.ok(await draft(w))
})

test('a repeated delivery and a replayed approval do not reach a newer draft', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  const first = (await link(w)).token
  assert.match(await send(w, 'اعتمد الرابط'), new RegExp(first))
  await send(w, 'إلغاء الطلب')
  await send(w, cooling)
  // The same words again with their first send time, as a redelivery under a new id would carry
  assert.match(await send(w, 'اعتمد الرابط', 25), older)
  assert.match(await send(w, 'إلغاء الطلب', 25), older)
  assert.equal(await link(w), undefined)
  assert.ok((await draft(w)).summary.includes('مكيف'))
})

test('a link is not closed by an older or same-second command', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const [, cancel] = await sameSecond(w, 'اعتمد الرابط', ['إلغاء الطلب'])
  assert.match(cancel, older)
  assert.match(await send(w, 'إلغاء الطلب', 20), older)
  assert.ok(await link(w))
  assert.match(await send(w, 'إلغاء الطلب'), /أغلقت الطلب/)
})

test('everyday wording and its yes are tied to this draft, in each dialect', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const phrases = ['خلاص ما أبي', 'مش عايز خلاص', 'خلص ما بدي', 'بديش', 'خلاص ما دايرو']
  for (const phrase of phrases) {
    assert.match(await send(w, phrase, 40), older, phrase)
    assert.equal((await state(w)).closeAsk, undefined, phrase)
  }
  for (const phrase of phrases) {
    assert.match(await send(w, phrase), /تقصد إلغاء طلب/, phrase)
    assert.match(await send(w, 'لا'), /باقي مفتوح/, phrase)
  }
  assert.match(await send(w, 'لا تلغي'), /باقي مفتوح/)
  assert.ok(await draft(w))
  await send(w, 'خلاص ما أبي')
  assert.match(await send(w, 'نعم'), /أغلقت الطلب/)
  assert.equal(await draft(w), undefined)
})

test('a yes does not close another draft that reuses the identifier', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'خلاص ما أبي')
  // Same expiry and same version label, opened later: a different draft
  await w.edit(CUSTOMER, (s) => {
    s.proposal.summary = 'صيانة مكيف في الرياض'
    s.proposal.since += 1
  })
  assert.match(await send(w, 'نعم'), /ما أغلقت شي/)
  assert.ok((await draft(w)).summary.includes('مكيف'))
})

test('a yes does not close another link that reuses the token', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط', 0)
  await send(w, 'خلاص ما أبي')
  await w.edit(CUSTOMER, (s) => {
    s.collection.since += 1
  })
  assert.match(await send(w, 'نعم'), /ما أغلقت شي/)
  assert.ok(await link(w))
})

test('a yes stamped in the same second as the refusal closes nothing', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const at = Date.now()
  await w.say(CUSTOMER, 'خلاص ما أبي', at)
  await w.settle(CUSTOMER)
  await w.say(CUSTOMER, 'نعم', at)
  await until(async () => w.texts(CUSTOMER).length > 2, 'a reply to the yes')
  assert.match(w.texts(CUSTOMER).at(-1)!, older)
  assert.ok(await draft(w))
})

test('a draft saved without a time still refuses older commands', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const legacy = (s: any) => {
    delete s.proposal.since
    delete s.proposal.rev
    delete s.closedThrough
    // Made five seconds ago
    s.proposal.until -= 5000
  }
  await w.edit(CUSTOMER, legacy)
  assert.match(await send(w, 'إلغاء الطلب', 60), older)
  assert.match(await send(w, 'اعتمد الرابط', 60), older)
  assert.ok(await draft(w))
  assert.equal(await link(w), undefined)
  // The harness stamps each message a second after the last: a fresh command works
  assert.match(await send(w, 'اعتمد الرابط'), /\/q\//)
})

test('a link saved without a time still refuses older commands', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  await w.edit(CUSTOMER, (s) => {
    delete s.collection.since
    // Approved five seconds ago
    s.collection.expires -= 5000
  })
  assert.match(await send(w, 'إلغاء الطلب', 60), older)
  assert.ok(await link(w))
  assert.match(await send(w, 'إلغاء الطلب'), /أغلقت الطلب/)
})

test('a chat wipe is honoured whenever it was sent', async (t) => {
  const w = await open(t)
  await send(w, furniture, 10)
  await send(w, 'امسح المحادثة', 40)
  assert.equal(await draft(w), undefined)
})

test('a draft opened by the model carries its time too', async (t) => {
  const w = await open(t)
  w.answer((body) =>
    body.tools
      ? { status: 'completed', output: [] }
      : {
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  annotations: [],
                  text: JSON.stringify({
                    service: 'نقل عفش',
                    city: 'الرياض',
                    role: 'quotes',
                    language: 'ar',
                    reply: '',
                    publicQuery: 'نقل عفش في الرياض',
                  }),
                },
              ],
            },
          ],
        },
  )
  await send(w, 'أبي نقل عفش', 20)
  assert.equal((await draft(w)).since, (await state(w)).lastInbound)
  assert.match(await send(w, 'إلغاء الطلب', 30), older)
  assert.ok(await draft(w))
  nobodyElse(w)
})

test('a pick sent before the link existed is not read as choosing its offer', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  await w.edit(CUSTOMER, (s) => {
    s.collection.offers = [
      { name: 'ورشة', price: 100, currency: 'SAR', kind: 'total', slot: 'غدا', nonce: 'a'.repeat(32) },
    ]
  })
  assert.match(await send(w, 'اعتمد 1', 20), /ما أقدر أتأكد إن اختيارك/)
  assert.match(await send(w, 'اعتمد 1'), /للمقارنة فقط/)
})

// The switch is on in this local mock only, to reach the path that turns a draft into invitations
test('an old send command does not turn a newer draft into invitations', async (t) => {
  const w = await open(t, { PARTNER_WHATSAPP_OUTREACH: 'on' })
  await send(w, furniture, 30)
  assert.match(await send(w, 'أرسل لهم', 40), older)
  assert.equal(await link(w), undefined)
  assert.ok(await draft(w))
  nobodyElse(w)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceReview, budgetIn } from './wa/prices.js'
import { page, quoteCommand, addOffer } from './wa/quotes.js'
import type { Tasks } from './wa/tasks.js'
const offer = (
  evidence: string,
  base: string,
  extra: string[] = [],
  kind = 'complete',
  currency = 'ريال',
) => ({ evidence, base, extra, kind, currency })
const a = offer('الأول ١٨٠ ريال والتوصيل ٥٠', '180', ['50'])
const b = offer('الثاني ٢١٠ ريال شامل', '210')
const visit = offer('الثالث ٣٠ ريال كشف فقط', '30')
const text = [a.evidence, b.evidence, visit.evidence, 'ميزانيتي ٢٢٠ ريال'].join('، ')
test('all-in total and budget difference exclude inspection quotes and compare only similar terms', () => {
  const run = (sameScope: boolean) => priceReview({ sameScope, offers: [a, b, visit] }, [text], 'ar')!
  assert.match(run(true), /أقل إجمالي · #2 · 210 ريال، يوفّر 20 ريال/)
  assert.match(run(true), /أقل من ميزانيتك بـ 10 ريال/)
  assert.match(run(true), /180 \+ 50 = 230/)
  assert.match(run(true), /#3 · كشف فقط/)
  assert.doesNotMatch(run(false), /يوفّر|أقل إجمالي/)
})
test('unsubstantiated numbers, reused fees and repeated offers fail, currencies stay separate', () => {
  for (const offers of [
    [a, a],
    [{ ...a, base: '199' }],
    [{ ...a, extra: ['50', '50'] }],
    [{ ...b, evidence: 'أرخص ٢١٠' }],
  ]) {
    assert.equal(priceReview({ sameScope: true, offers }, [text], 'ar'), undefined)
  }
  const usd = offer('USD 15.99', '15.99', [], 'complete', 'USD')
  const sar = offer('SAR 14.99', '14.99', [], 'complete', 'SAR')
  const run = priceReview({ sameScope: true, offers: [usd, sar] }, ['USD 15.99 or SAR 14.99'], 'en')!
  assert.doesNotMatch(run, /Savings|Lowest|Saves/)
  assert.match(run, /Confirm scope/)
  assert.equal(budgetIn('ميزانيتي ٣٠٠'), undefined)
  assert.equal(budgetIn('ميزانيتي ٣٠٠ ريال قطري'), undefined)
})
test('percentage charge and unknown currency do not qualify for ranking', () => {
  for (const o of [
    offer('300 + 15% tax SAR', '300', ['15']),
    offer('بدون تركيب 300 ريال', '300'),
    offer('300', '300'),
  ]) {
    const data = priceReview({ offers: [o], sameScope: true }, [o.evidence], 'ar')!
    assert.doesNotMatch(data, /أقل إجمالي|بسعر كامل/)
  }
})
test('private budget can be revised, excluded from provider page and negotiation', async () => {
  const s: Tasks = {}
  const command = (text: string) => quoteCommand(s, text, 100, 'https://example.test')!
  assert.match(command('اجمع لي عروض لنقل أثاث في الجبيل، ميزانيتي ٥٠٠ ريال سعودي'), /ميزانيتك الخاصة/)
  assert.doesNotMatch(command('اعتمد الرابط'), /500|٥٠٠|ميزاني/)
  const c = s.collection!
  assert.equal(c.summary, 'لنقل أثاث في الجبيل')
  assert.doesNotMatch(await page(200, c).text(), /500 ريال|٥٠٠|ميزاني/)
  const data = new URLSearchParams({
    price: '420.50',
    currency: 'SAR',
    slot: 'Today',
    kind: 'total',
    name: 'Example',
    nonce: 'a'.repeat(32),
    agree: 'yes',
  })
  assert.equal(addOffer(c, data, 120), 201)
  assert.match(command('وش تنصحني؟'), /أقل من ميزانيتك بـ 79.5 SAR/)
  assert.match(command('ميزانيتي ٤٠٠ ريال سعودي'), /فوق ميزانيتك بـ 20.5 SAR/)
  assert.match(command('فاوض العرض الأول'), /420.5 SAR/)
  assert.doesNotMatch(command('فاوض الأول'), /400|٤٠٠/)
  assert.match(command('Negotiate the first quote'), /Unsent draft/)
})

test('separately priced delivery is included even when flagged partial', () => {
  const run = priceReview(
    { offers: [{ ...a, kind: 'partial' }, b, visit], sameScope: true },
    [text],
    'ar',
  )!
  assert.match(run, /يوفّر 20 ريال/)
})
test('missing installation gives a threshold instead of inventing a total', () => {
  const one = offer('١٢٠٠ ريال بدون تركيب', '1200', [], 'partial')
  const two = offer('١٣٥٠ ريال شامل التركيب', '1350')
  const run = (scope: boolean) =>
    priceReview({ offers: [one, two], sameScope: scope }, [one.evidence, two.evidence], 'ar')!
  assert.match(run(true), /تكلفة التركيب.*أقل من 150 ريال/)
  assert.doesNotMatch(run(false), /أقل من 150/)
})

test('a literal pair with one missing charge gives the break-even even without model extraction', async () => {
  const { pairedQuotes } = await import('./wa/prices.js')
  const text =
    'قارن لي عرضين لنفس المكيف، الأول ١٢٠٠ ريال بدون تركيب والثاني ١٣٥٠ ريال شامل التركيب. وش أختار؟'
  assert.match(pairedQuotes(text, 'ar')!, /أقل من 150 ريال/)
  assert.equal(pairedQuotes(text.replace('لنفس', 'لنوعين من'), 'ar'), undefined)
  assert.equal(pairedQuotes(text.replace('١٣٥٠ ريال', '١٣٥٠ USD'), 'ar'), undefined)
})

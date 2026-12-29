// Two prices and one extra charge, as customers say it. The sum is done here, not by the model,
// and the charge is attached to the second offer only as a stated condition.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pairedQuotes } from './wa/prices.js'

test('the extra charge is added to the second offer and compared with the first', () => {
  assert.equal(
    pairedQuotes('المحل عطاني ٢٥٠ والثاني ٢٠٠ والكشف ٨٠ زيادة', 'ar'),
    'إذا الكشف على الثاني، يصير إجماليه 280 والأول أوفر بـ30 إذا كان سعره شاملًا.',
  )
})

test('the same form in other dialects, with a currency only when the customer named it', () => {
  assert.equal(
    pairedQuotes('واحد قالي ٥٠٠ جنيه والتاني ٤٠٠ جنيه والتركيب ١٥٠ زيادة، أختار مين؟', 'ar'),
    'إذا التركيب على الثاني، يصير إجماليه 550 جنيه والأول أوفر بـ50 جنيه إذا كان سعره شاملًا.',
  )
  assert.equal(
    pairedQuotes('الأول طلب 300 ريال، والثاني 200 ريال والتوصيل 50 ريال إضافي', 'ar'),
    'إذا التوصيل على الثاني، يصير إجماليه 250 ريال ويبقى أوفر من الأول بـ50 ريال إذا ما على الأول زيادة.',
  )
  assert.equal(
    pairedQuotes('الأول ٢٨٠ والثاني ٢٠٠ والشحن ٨٠ زيادة', 'ar'),
    'إذا الشحن على الثاني، يصير إجماليه 280 مثل الأول. اسأل الأول إذا سعره شامل.',
  )
})

test('anything less clear is left to the general comparison', () => {
  for (const text of [
    'المحل عطاني ٢٥٠ والثاني ٢٠٠ والكشف على الأول ٨٠ زيادة',
    'المحل عطاني ٢٥٠ ريال والثاني ٢٠٠ جنيه والكشف ٨٠ زيادة',
    'الأول ٢٥٠ والثاني ٢٠٠ والثالث ١٨٠ والكشف ٨٠ زيادة',
    'الأول ٢٥٠ للمتر والثاني ٢٠٠ والتركيب ٨٠ زيادة',
    'المحل عطاني ٢٥٠ والثاني ٢٠٠ والكشف ٨٠',
  ])
    assert.equal(pairedQuotes(text, 'ar'), undefined, text)
  assert.equal(pairedQuotes('المحل عطاني ٢٥٠ والثاني ٢٠٠ والكشف ٨٠ زيادة', 'en'), undefined)
})

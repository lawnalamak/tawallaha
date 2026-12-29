/** الرئيسية: تحية، سؤال واحد، ما يحتاج قرارك، وأمثلة حين لا طلبات. */
import { expect, test } from '@playwright/test'
import { account, AT, mock, request } from './mock'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const offer = {
  id: 'o1',
  requestId: 'r1',
  provider: { name: 'مزود أ', verified: false },
  price: 200,
  currency: 'SAR',
  priceKind: 'total' as const,
  fees: [],
  included: [],
  excluded: [],
  receivedAt: AT,
  state: 'active' as const,
  saved: false,
}
const note = (id: string, type: 'problem' | 'status_changed', requestId: string, read = false) => ({
  id,
  dedupeKey: id,
  type,
  requestId,
  title: 'تنبيه ' + id,
  at: AT,
  read,
})

test('تحية باسم صاحب الحساب والسؤال، بلا طلبات: أمثلة تملأ الصندوق ولا ترسل', async ({ page }) => {
  const a = account('a')
  a.account!.name = 'سالم'
  const api = await mock(page, { a })
  await page.goto('/')
  await expect(page.getByText('هلا سالم')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'وش تبي أتولّى لك اليوم؟' })).toBeVisible()
  await expect(page.locator('.home h2')).toHaveCount(0)
  const examples = page.locator('.examples button')
  await expect(examples).toHaveCount(3)
  const first = (await examples.first().innerText()).trim()
  await examples.first().click()
  const box = page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
  await expect(box).toHaveValue(first)
  // مثال آخر لا يمحو ما في الصندوق.
  await examples.nth(1).click()
  await expect(box).toHaveValue(first)
  expect(api.commands).toEqual([])
})

test('ما يحتاج قرارك أولًا، والتنبيه المهم غير المقروء وحده دون تكرار', async ({ page }) => {
  await mock(page, {
    a: account('a', {
      requests: [request('r1', 'مكيف المجلس'), request('r2', 'هدية الوالدة', { status: 'searching' })],
      offers: [offer],
      notifications: [
        note('n1', 'problem', 'r1'),
        note('n2', 'problem', 'r2'),
        note('n3', 'status_changed', 'r2'),
        note('n4', 'problem', 'r2', true),
      ],
    }),
  })
  await page.goto('/')
  await expect(page.locator('.turn .request-row')).toContainText(['مكيف المجلس'])
  await expect(page.locator('.ours .request-row')).toContainText(['هدية الوالدة'])
  await expect(page.locator('.alerts a')).toHaveCount(1)
  await expect(page.locator('.alerts a')).toContainText('تنبيه n2')
  await expect(page.locator('.alerts a')).toHaveAttribute('href', '#/requests/r2')
  await expect(page.locator('.examples')).toHaveCount(0)
})

test('شاشة صغيرة: الصندوق والتنقل ظاهران دون تمرير أفقي ولا قص', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await mock(page, { a: account('a') })
  await page.goto('/')
  await expect(page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'تسجيل صوتي' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const clipped = await page
    .locator('.nav a span')
    .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.parentElement!.clientWidth).length)
  expect(clipped).toBe(0)
})

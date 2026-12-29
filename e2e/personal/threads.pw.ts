/** لكل طلب محادثته: لا يُخمَّن ارتباط رسالة بآخر طلب، ولا تختلط المسودات ولا الردود المتأخرة. */
import { expect, test, type Page } from '@playwright/test'
import { account, held, message, mock, refresh, request } from './mock'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const two = () => ({
  a: account('a', {
    requests: [request('r1', 'مكيف المجلس'), request('r2', 'هدية الوالدة')],
    messages: [
      message('m1', 'المكيف ما يبرد', { requestId: 'r1' }),
      message('m2', 'أبشر، نشوف فني', { from: 'assistant', requestId: 'r1', replyTo: 'm1' }),
      message('m3', 'دور لي عطر هادي', { requestId: 'r2' }),
      message('m4', 'كيف الحال'),
    ],
  }),
  b: account('b'),
})

const box = (page: Page) => page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
const send = (page: Page) => page.getByRole('button', { name: 'أرسل', exact: true })
const log = (page: Page) => page.locator('.messages')
/** نص الرسالة وحده، لا اقتباسها في رد. */
const said = (page: Page, text: string) => log(page).locator('.bubble > p', { hasText: text })
const open = async (page: Page, path: string) => {
  await page.goto('/#' + path)
  await expect(box(page)).toBeVisible()
}

test('المحادثة العامة لا تخمّن طلبًا من آخر رسالة، وكل رسالة مرتبطة تدل على طلبها', async ({ page }) => {
  const api = await mock(page, two())
  await open(page, '/chat')
  await expect(said(page, 'دور لي عطر هادي')).toBeVisible()
  await expect(page.locator('.progress')).toHaveCount(0)
  const item = (text: string) => log(page).locator('li.message').filter({ hasText: text })
  await expect(item('دور لي عطر').getByRole('link', { name: 'طلب TW-2' })).toHaveAttribute(
    'href',
    '#/chat/r2',
  )
  await expect(item('كيف الحال').getByRole('link', { name: /طلب TW/ })).toHaveCount(0)
  await box(page).fill('سؤال عام')
  await send(page).click()
  await expect.poll(() => api.commands.length).toBe(1)
  expect(api.commands[0]).not.toHaveProperty('requestId')
})

test('محادثة الطلب تعرض رسائله وحدها وترسل ضمنه', async ({ page }) => {
  const api = await mock(page, two())
  await open(page, '/chat/r1')
  await expect(page.getByRole('heading', { name: 'مكيف المجلس' })).toBeVisible()
  await expect(log(page).locator('li.message')).toHaveCount(2)
  await expect(said(page, 'دور لي عطر هادي')).toHaveCount(0)
  await expect(said(page, 'كيف الحال')).toHaveCount(0)
  await box(page).fill('متى يوصل؟')
  await send(page).click()
  await expect.poll(() => api.commands.length).toBe(1)
  expect(api.commands[0]).toMatchObject({ type: 'message.send', requestId: 'r1' })
  await expect(said(page, 'متى يوصل؟')).toHaveCount(1)
  await open(page, '/chat/r2')
  await expect(said(page, 'متى يوصل؟')).toHaveCount(0)
})

test('مسودة كل محادثة مستقلة وتبقى بعد إعادة فتح التطبيق', async ({ page }) => {
  await mock(page, two())
  await open(page, '/chat/r1')
  await box(page).fill('مسودة المكيف')
  await open(page, '/chat/r2')
  await expect(box(page)).toHaveValue('')
  await box(page).fill('مسودة الهدية')
  await open(page, '/chat')
  await expect(box(page)).toHaveValue('')
  await box(page).fill('مسودة عامة')
  await page.reload()
  await expect(box(page)).toHaveValue('مسودة عامة')
  await open(page, '/chat/r1')
  await expect(box(page)).toHaveValue('مسودة المكيف')
  await open(page, '/chat/r2')
  await expect(box(page)).toHaveValue('مسودة الهدية')
})

test('رد متأخر يصل محادثته وحدها ولو انتقل المستخدم إلى غيرها ثم أعاد الفتح', async ({ page }) => {
  const api = await mock(page, two())
  await open(page, '/chat/r1')
  api.hold['/commands'] = 1
  await box(page).fill('رسالة متأخرة')
  await send(page).click()
  await held(api, 1)
  await page.evaluate(() => (location.hash = '/chat/r2'))
  await box(page).fill('أكتب للهدية')
  await api.held[0].release()
  await page.waitForTimeout(400)
  await expect(said(page, 'رسالة متأخرة')).toHaveCount(0)
  await expect(box(page)).toHaveValue('أكتب للهدية')
  await page.reload()
  await expect(said(page, 'دور لي عطر هادي')).toBeVisible()
  await expect(said(page, 'رسالة متأخرة')).toHaveCount(0)
  await open(page, '/chat/r1')
  await expect(said(page, 'رسالة متأخرة')).toHaveCount(1)
  await expect(box(page)).toHaveValue('')
})

test('تبديل الحساب أثناء رد متأخر: لا رسالة ولا مسودة من الأول، وتعود له مسودته', async ({ page }) => {
  const api = await mock(page, two())
  await open(page, '/chat/r2')
  await box(page).fill('مسودة صاحب الحساب الأول')
  await open(page, '/chat/r1')
  api.hold['/commands'] = 1
  await box(page).fill('رسالة صاحب الحساب الأول')
  await send(page).click()
  await held(api, 1)
  api.session = 'b'
  await refresh(page)
  await expect(page.getByText('مكيف المجلس')).toHaveCount(0)
  await api.held[0].release()
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByText('ما لقينا هذه الصفحة.')).toBeVisible()
  await open(page, '/chat')
  await expect(page.getByText('رسالة صاحب الحساب الأول')).toHaveCount(0)
  await expect(box(page)).toHaveValue('')
  api.session = 'a'
  await page.reload()
  await open(page, '/chat/r2')
  await expect(box(page)).toHaveValue('مسودة صاحب الحساب الأول')
  await open(page, '/chat')
  await expect(box(page)).toHaveValue('')
})

test('رابط محادثة طلب غير موجود يقال إنه غير موجود ولا يعرض رسائل غيره', async ({ page }) => {
  await mock(page, two())
  await page.goto('/#/chat/r9')
  await expect(page.getByText('ما لقينا هذه الصفحة.')).toBeVisible()
  await expect(page.locator('.messages')).toHaveCount(0)
  await expect(box(page)).toHaveCount(0)
})

test('قائمة المحادثات: العامة ومحادثة لكل طلب بعنوانه، والبحث يصل للمحادثة الصحيحة', async ({
  page,
}) => {
  await mock(page, two())
  await page.goto('/#/chats')
  const rows = page.locator('.conversation')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('المحادثة العامة')
  await expect(rows.filter({ hasText: 'مكيف المجلس' })).toContainText('أبشر، نشوف فني')
  await page.getByRole('searchbox').fill('عطر')
  await expect(rows.filter({ hasText: 'مكيف المجلس' })).toHaveCount(0)
  await rows.filter({ hasText: 'هدية الوالدة' }).click()
  await expect(page).toHaveURL(/#\/chat\/r2$/)
  await expect(said(page, 'دور لي عطر هادي')).toBeVisible()
})

test('شريط التنقل: الرئيسية والمحادثات وطلباتي والمحفوظات وحسابي', async ({ page }) => {
  await mock(page, two())
  await open(page, '/')
  const links = page.locator('.nav a')
  await expect(links).toHaveText(['الرئيسية', 'المحادثات', 'طلباتي', 'المحفوظات', 'حسابي'])
  await links.filter({ hasText: 'المحادثات' }).click()
  await expect(page).toHaveURL(/#\/chats$/)
  await open(page, '/chat/r1')
  await expect(page.locator('.nav a[aria-current="page"]')).toHaveText('المحادثات')
})

test('لا يختار الرئيسية طلبًا لرسالتك التالية عنك', async ({ page }) => {
  const api = await mock(page, two())
  await open(page, '/')
  await expect(page.getByRole('button', { name: 'أكمل آخر طلب' })).toHaveCount(0)
  await box(page).fill('طلب جديد تمامًا')
  await send(page).click()
  await expect.poll(() => api.commands.length).toBe(1)
  expect(api.commands[0]).not.toHaveProperty('requestId')
})

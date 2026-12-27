// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** The console where the owner will open it: under /admin/, behind the headers the server layer sends. */
import { expect, test } from './deps'
import { expectClosed } from './helpers'
import { enter } from './local'
import { totp } from '../../src/portals/admin/src/api/totp'

const FIRST_RUN = 'http://127.0.0.1:4176'

/**
 * Anything the page threw, was stopped from doing by its content policy, or could not load of itself. The API's own
 * refusals are answers, not faults, so the browser's line about a failed request is left out.
 */
function watch(page) {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && !/^Failed to load resource/.test(m.text()) && problems.push(m.text()))
  page.on('response', (r) => r.status() >= 400 && !r.url().includes('/api/admin/') && problems.push(`${r.status()} ${r.url()}`))
  return problems
}

test('a direct address opens after sign-in, stays after a reload, and closes on sign-out', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/admin/#/requests/R-2')
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
  await enter(page, 'deep')
  const content = page.locator('.content')
  await expect(content).toContainText('150 SAR')
  await expect(page).toHaveURL(/\/admin\/#\/requests\/R-2$/)
  await page.reload()
  await expect(content).toContainText('150 SAR')

  // Without the slash it is the same console.
  await page.goto('/admin#/requests/R-2')
  await expect(page).toHaveURL(/\/admin\/#\/requests\/R-2$/)

  await page.getByRole('button', { name: 'خروج' }).click()
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
  await page.reload()
  await expect(page.getByTestId('login')).toBeVisible()
  await page.goto('/admin/#/requests/R-2')
  await expectClosed(page)
  await expect(page.locator('body')).not.toContainText('150 SAR')
  expect(problems).toEqual([])
})

test('a session the server has ended closes the open page, and a reload does not bring it back', async ({ page }) => {
  await page.clock.install()
  await page.goto('/admin/#/requests/R-2')
  await enter(page, 'leave')
  await expect(page.locator('.content')).toContainText('150 SAR')
  await page.request.post('/__test__/expire', { data: { account: 'leave', how: 'absolute' } })
  await page.clock.fastForward(15_000)
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
  await page.reload()
  await expect(page.getByTestId('login')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('150 SAR')
})

test('the first owner activates from the invitation link and signs in', async ({ page }) => {
  const problems = watch(page)
  const invited = await page.request.post(`${FIRST_RUN}/__test__/owner-invite`, { data: { name: 'مالك وهمي', email: 'first.owner@example.test' } })
  const { link } = await invited.json()
  expect(link).toMatch(new RegExp(`^${FIRST_RUN}/admin/#/invite/[\\w-]+$`))
  const token = link.split('/').at(-1)

  await page.goto(link)
  await expect(page.getByLabel('رمز الدعوة')).toHaveValue(token)
  // The token does not stay in the address bar, so a reload forgets it and the link is opened again,
  // this time into a tab that already shows the console.
  await expect(page).toHaveURL(`${FIRST_RUN}/admin/#/`)
  await page.reload()
  await expect(page.getByLabel('كلمة مرور جديدة')).toHaveCount(0)
  await page.goto(link)
  await expect(page.getByLabel('رمز الدعوة')).toHaveValue(token)
  await expect(page).toHaveURL(`${FIRST_RUN}/admin/#/`)

  await page.getByLabel('كلمة مرور جديدة').fill('fixture first owner')
  await page.getByLabel('تأكيد كلمة المرور').fill('fixture first owner')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await page.getByRole('button', { name: 'تعذر المسح؟ أدخل المفتاح يدويًا' }).click()
  const secret = (await page.getByTestId('totp-secret').innerText()).replace(/\s/g, '')
  await page.getByLabel('رمز التحقق').fill(await totp(secret, Date.now()))
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  await expectClosed(page)

  await page.getByLabel(/البريد/).fill('first.owner@example.test')
  await page.getByLabel(/^كلمة المرور/).fill('fixture first owner')
  await page.locator('form button.primary').click()
  // A code is good once, so sign-in takes the next one.
  await page.getByLabel('رمز التحقق').fill(await totp(secret, Date.now() + 30_000))
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByRole('button', { name: 'خروج' })).toBeVisible()
  await expect(page.getByTestId('who')).toContainText('مالك وهمي')
  expect(problems).toEqual([])
})

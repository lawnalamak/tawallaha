/** The first screen by role, against the server build. */
import { expect, type Page } from '@playwright/test'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const TECHNICIAN = 'biz_a_e3'
const MANAGER = 'biz_a_e2'
const TASK = 'req_biz_a_0'

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const section = (page: Page, name: string) => page.locator('section').filter({ has: heading(page, name) })
const next = (page: Page) => heading(page, 'مهمتك التالية')
const teamNow = (page: Page) => heading(page, 'الفريق الآن')
const performance = (page: Page) => heading(page, 'أداؤك')
const pipeline = (page: Page) => heading(page, 'مسار العمل')

async function signedIn(page: Page, server: LocalServer, employee?: string) {
  await page.goto(server.whatsappLink('biz_a', employee))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
}

/** The owner gives one task to the technician, the way it is done in the app. */
async function assignToTechnician(page: Page, server: LocalServer) {
  await signedIn(page, server)
  await page.evaluate((id) => void (location.hash = `#/requests/${id}`), TASK)
  await page.getByRole('button', { name: 'إسناد', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('الموظف').selectOption(TECHNICIAN)
  await sheet.getByLabel('الفرع').selectOption('br_a2')
  await sheet.getByRole('button', { name: 'إسناد', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await page.context().clearCookies()
  await page.goto('about:blank')
}

test('the owner sees who is available and what waits for someone', async ({ page, server }) => {
  server.distribution.offered = true
  await signedIn(page, server)
  const team = section(page, 'الفريق الآن')
  await expect(team).toContainText(/المتاحون\s*3 من 3|المتاحون\s*٣ من ٣/)
  await expect(team.getByRole('link', { name: /بانتظار من يتولاها/ })).toHaveAttribute('href', '#/tasks')
  await expect(performance(page)).toBeVisible()
  await expect(next(page)).toHaveCount(0)
})

test('a manager sees the team and the figures', async ({ page, server }) => {
  server.distribution.offered = true
  await signedIn(page, server, MANAGER)
  await expect(teamNow(page)).toBeVisible()
  await expect(performance(page)).toBeVisible()
})

test('a technician sees the next task and no business figures', async ({ page, server }) => {
  server.distribution.offered = true
  await assignToTechnician(page, server)
  await signedIn(page, server, TECHNICIAN)
  const mine = section(page, 'مهمتك التالية')
  await expect(mine.locator('a[href="#/requests/req_biz_a_0"]')).toBeVisible()
  // Answering the customer is not a technician's to do, so no deadline for it is shown.
  await expect(mine).not.toContainText('المهلة')
  await expect(performance(page)).toHaveCount(0)
  await expect(pipeline(page)).toHaveCount(0)
  await expect(teamNow(page)).toHaveCount(0)
})

test('a technician with nothing assigned is told so', async ({ page, server }) => {
  server.distribution.offered = true
  await signedIn(page, server, TECHNICIAN)
  await expect(section(page, 'مهمتك التالية')).toContainText('لا توجد مهام مسندة إليك.')
})

test('without task distribution nothing is claimed to be assigned or on duty', async ({
  page,
  server,
}) => {
  await signedIn(page, server, TECHNICIAN)
  await expect(heading(page, 'المواعيد القادمة')).toBeVisible()
  await expect(next(page)).toHaveCount(0)
  await expect(teamNow(page)).toHaveCount(0)
  await expect(performance(page)).toHaveCount(0)
})

test('the owner keeps the usual first screen without task distribution', async ({ page, server }) => {
  await signedIn(page, server)
  await expect(performance(page)).toBeVisible()
  await expect(pipeline(page)).toBeVisible()
  await expect(teamNow(page)).toHaveCount(0)
})

/**
 * "My tasks", availability and assignment against the server build. The local server offers task
 * distribution only when a test turns it on, as the live server does not have it yet.
 */
import { expect, type Page } from '@playwright/test'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const A = 'برودة الدار'
const B = 'مطبعة المسار'
/** The people of the first business, by the names the seed gives them. */
const PEOPLE_OF_A = ['سامي (تجريبي)', 'ريم (تجريبي)', 'فهد (تجريبي)']
/** A request of the first business that nobody has taken yet. */
const NEW_A = 'req_biz_a_0'

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const duty = (page: Page) => page.getByRole('switch')
const claim = (page: Page) => page.getByRole('button', { name: 'أتولى الرد' })
const assign = (page: Page) => page.getByRole('button', { name: /^(إسناد|غيّر المسؤول)$/ })
const rows = (page: Page) => page.locator('main .tasks li')
/** The tab of the whole team's tasks; its name carries a count. */
const teamTab = (page: Page) => page.getByRole('button', { name: /^الفريق/ })
const toast = (page: Page) => page.getByRole('status')
/** Anything that points at a request of the first business, wherever it is on the page. */
const linksToA = (page: Page) => page.locator('a[href*="req_biz_a_"]')
const reconnect = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
const open = (page: Page, route: string) =>
  page.evaluate((hash) => void (location.hash = hash), `#/${route}`)

async function signedIn(page: Page, server: LocalServer, business = 'biz_a', employee?: string) {
  await page.goto(server.whatsappLink(business, employee))
  await expect(heading(page, 'الرئيسية')).toBeVisible()
}
/** Another tab of the same browser signs in: the cookie changes under the first one. */
async function switchInAnotherTab(page: Page, server: LocalServer, business: string, employee?: string) {
  const tab = await page.context().newPage()
  await signedIn(tab, server, business, employee)
  await tab.close()
}

/**
 * Holds the next answer of one route. The server has already produced it for whoever was signed in
 * when it was asked, and it reaches the page only on `release`.
 */
async function holdNextAnswer(page: Page, url: RegExp) {
  let release!: () => void
  let arrived!: () => void
  const opened = new Promise<void>((done) => (release = done))
  const held = new Promise<void>((done) => (arrived = done))
  let first = true
  await page.route(url, async (route) => {
    if (!first) return route.continue()
    first = false
    const response = await route.fetch()
    arrived()
    await opened
    await route.fulfill({ response })
  })
  return {
    held,
    async release() {
      const answered = page.waitForResponse((r) => url.test(r.url()))
      release()
      await (await answered).finished()
      // Two painted frames after it landed.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
    },
  }
}

/**
 * Records whether anything of the first business is drawn from this moment on, even for one frame:
 * an answer overwritten a moment later has still been shown.
 */
async function watchForA(page: Page) {
  await page.evaluate((names) => {
    const seen = () =>
      !!document.querySelector('a[href*="req_biz_a_"]') ||
      names.some((name) => document.body.textContent!.includes(name))
    const w = window as unknown as { shownA: boolean }
    w.shownA = seen()
    new MutationObserver(() => {
      w.shownA ||= seen()
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  }, [A, ...PEOPLE_OF_A])
  return () => page.evaluate(() => (window as unknown as { shownA: boolean }).shownA)
}

test.describe('a server without task distribution', () => {
  test('shows no availability switch, no claiming and no assignment', async ({ page, server }) => {
    await signedIn(page, server)
    await expect(duty(page)).toHaveCount(0)
    await open(page, 'tasks')
    await expect(heading(page, 'مهامي')).toBeVisible()
    await expect(claim(page)).toHaveCount(0)
    await open(page, `requests/${NEW_A}`)
    await expect(page.locator('#next-step')).toBeVisible()
    await expect(page.locator('#holder')).toHaveCount(0)
    await expect(claim(page)).toHaveCount(0)
    await expect(assign(page)).toHaveCount(0)
  })

  test('controls that were shown go away when the support does', async ({ page, server }) => {
    server.distribution.offered = true
    await signedIn(page, server)
    await expect(duty(page)).toBeVisible()
    await open(page, `requests/${NEW_A}`)
    await expect(claim(page)).toBeVisible()
    await expect(assign(page)).toBeVisible()

    server.distribution.capabilities = ['team', 'branches']
    await reconnect(page)
    await expect(duty(page)).toHaveCount(0)
    await expect(claim(page)).toHaveCount(0)
    await expect(assign(page)).toHaveCount(0)
    await open(page, 'tasks')
    await expect(heading(page, 'مهامي')).toBeVisible()
    await expect(claim(page)).toHaveCount(0)
  })

  test('a server that names neither availability nor assignment offers neither', async ({
    page,
    server,
  }) => {
    server.distribution.offered = true
    server.distribution.capabilities = ['team', 'claim']
    await signedIn(page, server)
    await expect(duty(page)).toHaveCount(0)
    await open(page, `requests/${NEW_A}`)
    await expect(claim(page)).toBeVisible()
    await expect(assign(page)).toHaveCount(0)
  })
})

test.describe('tasks that leave an employee’s scope', () => {
  test.beforeEach(({ server }) => {
    server.distribution.offered = true
  })

  for (const status of [409, 404]) {
    test(`losing a claim (${status}) refreshes the team list without waiting for polling`, async ({
      page,
      server,
    }) => {
      await signedIn(page, server, 'biz_a', await server.makeAgent())
      await open(page, 'tasks')
      await teamTab(page).click()
      const row = rows(page).filter({ has: page.locator(`a[href$="/${NEW_A}"]`) })
      await expect(row).toBeVisible()
      await server.distribute({ type: 'claim', requestId: NEW_A, expectedRevision: 0 })
      // Same public errors as the Worker. The local simulator only returns generic conflicts.
      await page.route('**/partner/v1/dispatch/actions', (route) =>
        route.fulfill({ status, json: { error: status === 409 ? 'claim_lost' : 'not_found' } }),
      )
      const refreshed = page.waitForResponse(/\/partner\/v1\/dispatch$/, { timeout: 4500 })
      await row.getByRole('button', { name: 'أتولى الرد' }).click()
      await refreshed
      await expect(row).toHaveCount(0)
      await expect(toast(page)).toContainText(status === 409 ? 'تغيّرت حالة الطلب' : 'غير موجود')
      await expect(toast(page)).not.toContainText('سامي')
    })
  }

  test('releasing a technician task replaces detail with the empty personal list', async ({
    page,
    server,
  }) => {
    await server.distribute({
      type: 'assign',
      requestId: NEW_A,
      expectedRevision: 0,
      employeeId: 'biz_a_e3',
      branchId: 'br_a2',
    })
    await signedIn(page, server, 'biz_a', 'biz_a_e3')
    await open(page, 'tasks')
    await rows(page).getByRole('link').click()
    const leave = page.getByRole('button', { name: 'أترك المهمة' })
    await leave.click()
    // The Worker denies the detail as soon as it leaves the technician’s scope.
    await page.route('**/partner/v1/requests/' + NEW_A, (route) =>
      route.fulfill({ status: 404, json: { error: 'not_found' } }),
    )
    await page.getByRole('dialog').getByRole('button', { name: 'أترك المهمة' }).click()
    await expect(heading(page, 'مهامي')).toBeVisible()
    await expect(page.getByText('لا توجد مهام مسندة إليك.')).toBeVisible()
    await expect(page.getByText('ادخل بحساب آخر')).toHaveCount(0)
    await expect(rows(page)).toHaveCount(0)
    await expect(teamTab(page)).toHaveCount(0)
    await page.goBack()
    await expect(page).not.toHaveURL(new RegExp(NEW_A))
  })
})

test.describe('a late answer after the account changed', () => {
  test.beforeEach(({ server }) => {
    server.distribution.offered = true
  })

  // Each answer is held on the screen that draws it.
  for (const [what, url, screen] of [
    ['task list', /\/partner\/v1\/dispatch$/, 'tasks'],
    ['request list', /\/partner\/v1\/requests\?/, 'requests'],
    ['workspace, with its notifications', /\/partner\/v1\/workspace$/, 'tasks'],
  ] as const)
    test(`of another business: a late ${what} shows nothing of the first one`, async ({
      page,
      server,
    }) => {
      await signedIn(page, server)
      await open(page, screen)
      if (screen === 'tasks') {
        await teamTab(page).click()
        await expect(rows(page).first()).toBeVisible()
      } else await expect(linksToA(page).first()).toBeVisible()
      const late = await holdNextAnswer(page, url)
      await reconnect(page)
      await late.held
      await switchInAnotherTab(page, server, 'biz_b')
      await reconnect(page)
      await expect(page.getByText(B).first()).toBeAttached()
      const shownA = await watchForA(page)
      await late.release()
      expect(await shownA()).toBe(false)

      for (const route of ['tasks', 'notifications']) {
        await open(page, route)
        await expect(heading(page, route === 'tasks' ? 'مهامي' : 'التنبيهات')).toBeVisible()
        await expect(linksToA(page)).toHaveCount(0)
        await expect(page.getByText(A)).toHaveCount(0)
        await expect(page.getByText('سامي')).toHaveCount(0)
      }
    })

  test('of another employee: the owner’s tasks never reach the technician', async ({ page, server }) => {
    await signedIn(page, server)
    await open(page, 'tasks')
    await teamTab(page).click()
    await expect(rows(page).first()).toBeVisible()
    const late = await holdNextAnswer(page, /\/partner\/v1\/dispatch$/)
    await reconnect(page)
    await late.held
    await switchInAnotherTab(page, server, 'biz_a', 'biz_a_e3')
    await reconnect(page)
    // A technician has one list and no team view.
    await expect(teamTab(page)).toHaveCount(0)
    // The owner's team view, drawn even for one frame, is what must not happen.
    await page.evaluate(() => {
      const w = window as unknown as { teamShown: boolean }
      w.teamShown = false
      new MutationObserver(() => {
        w.teamShown ||= !!document.querySelector('.segments, .tasks li')
      }).observe(document.body, { subtree: true, childList: true })
    })
    await late.release()
    expect(await page.evaluate(() => (window as unknown as { teamShown: boolean }).teamShown)).toBe(false)
    await expect(teamTab(page)).toHaveCount(0)
    await expect(rows(page)).toHaveCount(0)
    await expect(claim(page)).toHaveCount(0)
  })

  test('to a claim: nothing of the first business follows it', async ({ page, server }) => {
    await signedIn(page, server)
    await open(page, `requests/${NEW_A}`)
    const late = await holdNextAnswer(page, /\/partner\/v1\/dispatch\/actions$/)
    await claim(page).click()
    await late.held
    await switchInAnotherTab(page, server, 'biz_b')
    await reconnect(page)
    await expect(page.getByText('هذا الطلب غير متاح لهذا الحساب')).toBeVisible()
    const shownA = await watchForA(page)
    await late.release()
    expect(await shownA()).toBe(false)
    await expect(page.locator('#holder')).toHaveCount(0)
    await expect(toast(page)).not.toContainText('أنت تتولى هذا الطلب')
    await expect(page.getByText(A)).toHaveCount(0)
    await open(page, 'notifications')
    await expect(linksToA(page)).toHaveCount(0)
  })
})

/**
 * The other order: the answer lands before the screen has any other way to learn that the account
 * changed. Arriving is enough to make it check, and the screen follows the new account.
 */
test.describe('an answer that lands before the switch is noticed', () => {
  for (const [what, url] of [
    ['task list', /\/partner\/v1\/dispatch$/],
    ['request list', /\/partner\/v1\/requests\?/],
    ['workspace', /\/partner\/v1\/workspace$/],
  ] as const)
    test(`${what}: it is not taken, and the first account leaves the screen`, async ({
      page,
      server,
    }) => {
      server.distribution.offered = true
      await signedIn(page, server)
      await open(page, 'tasks')
      await teamTab(page).click()
      await expect(rows(page).first()).toBeVisible()
      const late = await holdNextAnswer(page, url)
      await reconnect(page)
      await late.held
      await switchInAnotherTab(page, server, 'biz_b')
      await late.release()
      // No reconnect here, and well inside the 15 second poll.
      await expect(page.getByText(B).first()).toBeAttached()
      await expect(linksToA(page)).toHaveCount(0)
      await expect(page.getByText(A)).toHaveCount(0)
    })
})
